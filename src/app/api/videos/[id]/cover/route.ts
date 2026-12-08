import { writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { contentLengthExceeds, ok } from "@/lib/http";
import { MEDIA_ROOT, ensureDir } from "@/lib/media";
import { mediaKeyFromPath } from "@/lib/media-sign";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

const MAX_COVER_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MEDIA_KEY = /^[A-Za-z0-9_-]{1,64}$/;

/** 只看 magic bytes，不信任客户端声明的 Content-Type */
function sniffImage(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/**
 * 作者上传自定义封面。沿用媒体目录约定：文件落在该视频已有的 /media/{mediaKey}/ 下，
 * 生成 poster.webp（1280×720）与 thumb.webp（480×270），只更新 coverUrl。
 */
async function handlePOST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const video = await prisma.video.findFirst({
    where: { id, isDeleted: false },
    select: {
      id: true,
      authorId: true,
      coverUrl: true,
      sources: { select: { url: true }, take: 1 },
    },
  });
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  if (video.authorId !== user.id) return apiError(403, "FORBIDDEN", "只能修改自己的封面");

  if (contentLengthExceeds(req, MAX_COVER_BYTES + 1024 * 1024)) {
    return apiError(413, "FILE_TOO_LARGE", "封面不能超过 5MB");
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return apiError(400, "INVALID_INPUT", "上传内容解析失败");
  }

  const file = form.get("file");
  if (!(file instanceof File)) return apiError(400, "INVALID_INPUT", "缺少 file 字段");
  if (file.size === 0) return apiError(400, "INVALID_INPUT", "文件为空");
  if (file.size > MAX_COVER_BYTES) return apiError(413, "FILE_TOO_LARGE", "封面不能超过 5MB");
  if (file.type && !ALLOWED_TYPES.has(file.type)) {
    return apiError(415, "UNSUPPORTED_MEDIA_TYPE", "封面只支持 JPEG / PNG / WebP");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const sniffed = sniffImage(buffer);
  if (!sniffed || !ALLOWED_TYPES.has(sniffed)) {
    return apiError(415, "UNSUPPORTED_MEDIA_TYPE", "封面只支持 JPEG / PNG / WebP");
  }

  // 找到这条视频已经在用的媒体目录；没有就按约定用 video.id
  const fromCover = video.coverUrl ? mediaKeyFromPath(video.coverUrl) : null;
  const fromSource = video.sources[0] ? mediaKeyFromPath(video.sources[0].url) : null;
  const mediaKey = [fromCover, fromSource].find((key) => key && MEDIA_KEY.test(key)) ?? video.id;

  const dir = path.join(MEDIA_ROOT, mediaKey);
  const posterPath = path.join(dir, "poster.webp");
  const thumbPath = path.join(dir, "thumb.webp");

  // 先解码成内存里的 WebP；解码失败是类型问题（415），写盘失败才是服务端问题（500）
  let poster: Buffer;
  let thumb: Buffer;
  try {
    const image = sharp(buffer).rotate();
    [poster, thumb] = await Promise.all([
      image.clone().resize(1280, 720, { fit: "cover", position: "centre" }).webp({ quality: 80 }).toBuffer(),
      image.clone().resize(480, 270, { fit: "cover", position: "centre" }).webp({ quality: 75 }).toBuffer(),
    ]);
  } catch {
    return apiError(415, "UNSUPPORTED_MEDIA_TYPE", "图片无法解析");
  }

  const coverUrl = `/media/${mediaKey}/poster.webp`;
  try {
    await ensureDir(dir);
    await writeFile(posterPath, poster);
    await writeFile(thumbPath, thumb);
    // 封面是原地覆盖同一路径，必须 bump media_version 让旧签名立即失效
    await prisma.video.update({
      where: { id },
      data: { coverUrl, mediaVersion: { increment: 1 } },
    });
  } catch (error) {
    console.error("[api/videos/:id/cover] 落盘失败", error);
    return apiError(500, "INTERNAL_ERROR", "封面保存失败，请稍后重试");
  }

  return ok({ video: { id, coverUrl } }, { status: 201, headers: { "Cache-Control": "no-store" } });
}

export const POST = withRouteLog("/api/videos/[id]/cover", handlePOST);
