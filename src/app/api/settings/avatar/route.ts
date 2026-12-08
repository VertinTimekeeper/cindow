import { writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { contentLengthExceeds, ok } from "@/lib/http";
import { MEDIA_ROOT, ensureDir } from "@/lib/media";
import { signedAvatarUrl } from "@/lib/personal";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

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
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return null;
}

/**
 * 换头像。存储落在媒体根目录下的 `avatars/`，文件名用 userId 固定，
 * 所以同一个人反复换头像不会堆文件；URL 带 userId，浏览器缓存可控。
 * 头像和封面一样走 `/media` 路由，因此对外返回的是签名后的地址，库里只存未签名的路径。
 */
async function handlePOST(req: Request) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  if (contentLengthExceeds(req, MAX_AVATAR_BYTES + 1024 * 1024)) {
    return apiError(413, "FILE_TOO_LARGE", "头像不能超过 2MB");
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
  if (file.size > MAX_AVATAR_BYTES) return apiError(413, "FILE_TOO_LARGE", "头像不能超过 2MB");
  if (file.type && !ALLOWED_TYPES.has(file.type)) {
    return apiError(415, "UNSUPPORTED_MEDIA_TYPE", "头像只支持 JPEG / PNG / WebP");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const sniffed = sniffImage(buffer);
  if (!sniffed || !ALLOWED_TYPES.has(sniffed)) {
    return apiError(415, "UNSUPPORTED_MEDIA_TYPE", "头像只支持 JPEG / PNG / WebP");
  }

  let webp: Buffer;
  try {
    webp = await sharp(buffer).rotate().resize(256, 256, { fit: "cover", position: "centre" }).webp({ quality: 82 }).toBuffer();
  } catch {
    return apiError(415, "UNSUPPORTED_MEDIA_TYPE", "图片无法解析");
  }

  const dir = path.join(MEDIA_ROOT, "avatars");
  const filename = `${viewer.id}.webp`;
  const avatarUrl = `/media/avatars/${filename}`;

  try {
    await ensureDir(dir);
    await writeFile(path.join(dir, filename), webp);
    await prisma.user.update({ where: { id: viewer.id }, data: { avatarUrl } });
  } catch (error) {
    console.error("[api/settings/avatar] 落盘失败", error);
    return apiError(500, "INTERNAL_ERROR", "头像保存失败，请稍后重试");
  }

  return ok(
    { avatarUrl: signedAvatarUrl(avatarUrl), path: avatarUrl },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

export const POST = withRouteLog("/api/settings/avatar", handlePOST);
