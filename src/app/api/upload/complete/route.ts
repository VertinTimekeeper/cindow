import { createReadStream, createWriteStream } from "node:fs";
import { rm, stat, mkdir as mkdirFs } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { apiError, fromPrismaError } from "@/lib/errors";
import { notifyVideoCompleted } from "@/lib/events/notify";
import { ok, readJson, str } from "@/lib/http";
import { MEDIA_ROOT, probeDurationMs } from "@/lib/media";
import { buildDerivatives } from "@/server/media/derive";

export const runtime = "nodejs";
export const maxDuration = 600;

const STAGING_ROOT = path.join(MEDIA_ROOT, "staging");
const UPLOAD_ID = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_CHUNKS = Math.ceil(MAX_FILE_BYTES / MAX_CHUNK_BYTES);

function safeExt(filename: string): string {
  const ext = path.extname(filename).replace(".", "").toLowerCase();
  return /^[a-z0-9]{1,5}$/.test(ext) ? ext : "mp4";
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

/** 校验分片齐全且总大小与声明一致 */
async function verifyChunks(dir: string, totalChunks: number, fileSize: number) {
  let sum = 0;
  for (let index = 0; index < totalChunks; index += 1) {
    try {
      const info = await stat(path.join(dir, `chunk-${index}`));
      if (!info.isFile()) return false;
      sum += info.size;
    } catch {
      return false;
    }
  }
  return sum === fileSize;
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return apiError(401, "UNAUTHORIZED", "请先登录再上传");
  }

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const uploadId = str(body.uploadId, 64);
  const totalChunks = Number(body.totalChunks);
  const fileSize = Number(body.fileSize);
  const filename = str(body.filename, 255) || "upload.mp4";
  const title = str(body.title, 120) || path.basename(filename, path.extname(filename)).slice(0, 120);
  const description = str(body.description, 5000);
  const categoryId = str(body.categoryId, 40) || null;
  const tagNames = str(body.tags, 200)
    .split(/[,，\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 8);

  if (!UPLOAD_ID.test(uploadId)) {
    return apiError(400, "INVALID_INPUT", "缺少合法的 uploadId");
  }
  if (!Number.isInteger(totalChunks) || totalChunks <= 0 || totalChunks > MAX_CHUNKS) {
    return apiError(400, "INVALID_INPUT", "totalChunks 不合法");
  }
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0 || fileSize > MAX_FILE_BYTES) {
    return apiError(400, "INVALID_INPUT", "fileSize 不合法");
  }
  // 与分片接口同一口径：分片数必须能从 fileSize 推导出来，避免自报值绕过校验
  const expectedChunks = Math.ceil(fileSize / MAX_CHUNK_BYTES);
  if (totalChunks !== expectedChunks) {
    return apiError(400, "INVALID_INPUT", `totalChunks 应为 ${expectedChunks}`);
  }

  if (categoryId) {
    const category = await prisma.category.findUnique({ where: { id: categoryId }, select: { id: true } });
    if (!category) return apiError(400, "INVALID_INPUT", "分区不存在");
  }

  // staging 按用户隔离：别人的 uploadId 在本人目录下不存在，天然无法认领或覆盖
  const stagingDir = path.join(STAGING_ROOT, user.id, uploadId);
  const complete = await verifyChunks(stagingDir, totalChunks, fileSize);
  if (!complete) {
    // 分片不存在、归属不对或已被合并过，都归为这一类；不用 410 以免暴露「别人是否存在该上传」
    return apiError(400, "INCOMPLETE_UPLOAD", "分片不完整、不属于当前用户或已完成");
  }

  let video: { id: string };
  try {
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

  const ext = safeExt(filename);
  const dir = path.join(MEDIA_ROOT, video.id);
  const originalPath = path.join(dir, `original.${ext}`);

  try {
    await mkdirFs(dir, { recursive: true });
    // 逐块追加写，避免把 2GB 文件整体读进内存
    for (let index = 0; index < totalChunks; index += 1) {
      await pipeline(
        createReadStream(path.join(stagingDir, `chunk-${index}`)),
        createWriteStream(originalPath, { flags: index === 0 ? "w" : "a" }),
      );
    }

    const info = await stat(originalPath);
    if (info.size !== fileSize) {
      throw new Error(`合并后大小不一致: ${info.size} != ${fileSize}`);
    }

    const durationSec = Math.max(1, Math.round((await probeDurationMs(originalPath)) / 1000));
    const derived = await buildDerivatives({ mediaKey: video.id, dir, originalPath, durationSec });

    const sources = [
      {
        label: "original",
        width: 0,
        height: 0,
        bitrate: 0,
        filesize: fileSize,
        url: `/media/${video.id}/original.${ext}`,
      },
      ...derived.sources,
    ].sort((a, b) => b.height - a.height);

    const updated = await prisma.video.update({
      where: { id: video.id },
      data: {
        status: "published",
        publishedAt: new Date(),
        durationSec,
        coverUrl: derived.coverUrl,
        sources: { create: sources },
      },
      select: { id: true, title: true, status: true },
    });

    await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    await notifyVideoCompleted(updated.id).catch((error) => {
      console.error("[upload/complete] NOTIFY 失败", error);
    });

    return ok({ video: updated }, { status: 201 });
  } catch (error) {
    console.error("[upload/complete] 处理失败", error);
    // 失败也清理分片：避免半成品长期占着 staging，且不允许重试同一 uploadId 反复合并
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    await prisma.video.update({ where: { id: video.id }, data: { status: "rejected" } }).catch(() => {});
    return apiError(500, "INTERNAL_ERROR", "合并或转码失败，请重新上传");
  }
}
