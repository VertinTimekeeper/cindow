import path from "node:path";
import { rename, rm, statfs, writeFile } from "node:fs/promises";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { apiError, fromPrismaError } from "@/lib/errors";
import { contentLengthExceeds, ok, str } from "@/lib/http";
import { MEDIA_ROOT, ensureDir, probeDurationMs } from "@/lib/media";
import { MAX_VIDEO_DURATION_MS } from "@/server/media/limits";
import { enqueueTranscode } from "@/server/media/transcodeQueue";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";
export const maxDuration = 600;

const MAX_BYTES = 2 * 1024 * 1024 * 1024;
/** 与分片路径共用 staging/<userId>/ 暂存区：先写暂存目录，再 rename 进媒体目录，失败时整目录清掉 */
const STAGING_ROOT = path.join(MEDIA_ROOT, "staging");
const DISK_REJECT_RATIO = 0.85;
const EXT_BY_TYPE: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/x-matroska": "mkv",
};

async function diskStatus() {
  await ensureDir(MEDIA_ROOT);
  const stats = await statfs(MEDIA_ROOT);
  const blockSize = Number(stats.bsize);
  const total = Number(stats.blocks) * blockSize;
  const free = Number(stats.bavail) * blockSize;
  return { free, usedRatio: total > 0 ? 1 - free / total : 0 };
}

function safeExt(file: File): string {
  const byType = EXT_BY_TYPE[file.type];
  if (byType) return byType;
  const fromName = path.extname(file.name).replace(".", "").toLowerCase();
  return /^[a-z0-9]{1,5}$/.test(fromName) ? fromName : "mp4";
}

function tagSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_-]/gu, "")
    .slice(0, 32);
  return slug || "tag";
}

async function handlePOST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return apiError(401, "UNAUTHORIZED", "请先登录再投稿");
  }

  // multipart 解析会把整个 body 读进内存，先按 Content-Length 挡住明显超过 2GB 的请求
  if (contentLengthExceeds(req, MAX_BYTES + 1024 * 1024)) {
    return apiError(413, "FILE_TOO_LARGE", "单个文件不能超过 2GB");
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return apiError(400, "INVALID_INPUT", "上传内容解析失败");
  }

  const file = form.get("file");
  if (!(file instanceof File)) return apiError(400, "INVALID_INPUT", "请选择视频文件");
  if (file.size === 0) return apiError(400, "INVALID_INPUT", "文件为空");
  if (file.size > MAX_BYTES) return apiError(413, "FILE_TOO_LARGE", "单个文件不能超过 2GB");

  // 与分片上传同一口径：磁盘 ≥85% 或余量不足 1.5 倍文件大小都直接拒绝
  const disk = await diskStatus();
  if (disk.usedRatio >= DISK_REJECT_RATIO) {
    return apiError(507, "INSUFFICIENT_STORAGE", "服务器存储空间不足，请稍后重试", {
      "Retry-After": "60",
    });
  }
  if (disk.free < file.size * 1.5) {
    return apiError(507, "INSUFFICIENT_STORAGE", "剩余空间不足以容纳该文件及其转码产物，请稍后重试", {
      "Retry-After": "60",
    });
  }

  const title = str(form.get("title"), 120) || file.name.replace(/\.[^.]+$/, "").slice(0, 120);
  const description = str(form.get("description"), 5000);
  const categoryId = str(form.get("categoryId"), 40) || null;
  const tagNames = str(form.get("tags"), 200)
    .split(/[,，\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 8);

  if (categoryId) {
    const category = await prisma.category.findUnique({ where: { id: categoryId }, select: { id: true } });
    if (!category) return apiError(400, "INVALID_INPUT", "分区不存在");
  }

  let video: { id: string };
  try {
    // 先建行拿到 video.id，媒体目录固定用 video.id（台账「媒体目录的根与命名」）
    video = await prisma.video.create({
      data: {
        authorId: user.id,
        title,
        description,
        categoryId,
        status: "processing",
        visibility: "public",
        tags: {
          create: tagNames.map((name) => ({
            tag: {
              connectOrCreate: {
                where: { name },
                create: { name, slug: tagSlug(name) },
              },
            },
          })),
        },
      },
      select: { id: true },
    });
  } catch (error) {
    const mapped = fromPrismaError(error);
    if (mapped) return mapped;
    throw error;
  }

  const ext = safeExt(file);
  const dir = path.join(MEDIA_ROOT, video.id);
  const tmpDir = path.join(STAGING_ROOT, user.id, video.id);
  const originalPath = path.join(tmpDir, `original.${ext}`);

  try {
    // 先写暂存目录：写完再整体 rename 进媒体目录，播放侧永远不会看到半个文件
    await ensureDir(tmpDir);
    await writeFile(originalPath, Buffer.from(await file.arrayBuffer()));

    // Route Handler 这一道时长闸：ffprobe 拿不到时长时不拦，交给 worker 再查
    const durationMs = await probeDurationMs(originalPath);
    if (durationMs > MAX_VIDEO_DURATION_MS) {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      await prisma.video.update({ where: { id: video.id }, data: { status: "failed" } }).catch(() => {});
      return apiError(400, "VIDEO_TOO_LONG", "视频时长超过 120 分钟上限，该文件已拒绝并清理");
    }

    await ensureDir(MEDIA_ROOT);
    await rename(tmpDir, dir);

    // 落盘后只入队：转码交给 worker，请求立即返回，前端轮询进度接口
    const job = await enqueueTranscode(video.id);

    return ok(
      { video: { id: video.id, status: "processing" }, job: { status: job.status } },
      { status: 201 },
    );
  } catch (error) {
    console.error("[upload] 处理失败", error);
    // 暂存目录与媒体目录都清掉：不留半成品占空间，也不让后续重试读到残缺原片
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    // 行已创建，失败时置 failed（处理失败），避免永远停在 processing
    await prisma.video.update({ where: { id: video.id }, data: { status: "failed" } }).catch(() => {});
    return apiError(500, "INTERNAL_ERROR", "投稿处理失败，请稍后重试");
  }
}

export const POST = withRouteLog("/api/videos/upload", handlePOST);
