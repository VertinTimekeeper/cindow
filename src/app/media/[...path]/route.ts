import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { prisma } from "@/lib/db";
import { MEDIA_ROOT } from "@/lib/media";
import { verifyMediaSignature } from "@/lib/media-sign";

const VIDEO_CACHE_CONTROL = "private, max-age=14400, no-transform";
// 封面路径固定（poster.webp / thumb.webp），换图后 URL 不变，必须回源用 ETag/Last-Modified 验证，
// 否则浏览器会继续用最长 4 小时的旧图。no-cache 允许缓存但每次使用前必须 revalidate。
const IMAGE_CACHE_CONTROL = "private, no-cache, no-transform";
const NO_STORE = "no-store";
const IMAGE_EXTENSIONS = new Set([".webp", ".jpg", ".jpeg", ".png"]);

function etagMatches(header: string, etag: string): boolean {
  return header
    .split(",")
    .map((item) => item.trim())
    .some((item) => item === "*" || item === etag || item === `W/${etag}`);
}

function notModified(etag: string, lastModified: string, cacheControl: string) {
  return new Response(null, {
    status: 304,
    headers: {
      ETag: etag,
      "Last-Modified": lastModified,
      "Cache-Control": cacheControl,
    },
  });
}

function forbidden(kind: "EXPIRED" | "INVALID") {
  return new Response(null, {
    status: 403,
    headers: {
      "X-Cindow-Auth": kind,
      "Cache-Control": NO_STORE,
    },
  });
}

function notFound() {
  return new Response(null, {
    status: 404,
    headers: { "Cache-Control": NO_STORE },
  });
}

function rangeNotSatisfiable(size: number) {
  return new Response(null, {
    status: 416,
    headers: {
      "Content-Range": `bytes */${size}`,
      "Cache-Control": NO_STORE,
    },
  });
}

const CONTENT_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".m4a": "audio/mp4",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".vtt": "text/vtt",
};

/**
 * 本地媒体文件服务，支持 HTTP Range，浏览器才能拖动进度条。
 * 鉴权只认短时 HMAC 签名，不读 cookie/session（ADR-002）。
 * 生产环境把视频放对象存储 + CDN 由 CDN 处理 Range，这条路由就只服务封面等小文件。
 */
async function serve(
  request: Request,
  ctx: { params: Promise<{ path: string[] }> },
  withBody: boolean,
): Promise<Response> {
  const { path: segments } = await ctx.params;
  const filePath = path.resolve(MEDIA_ROOT, ...segments);

  // 防目录穿越；鉴权失败统一 403，body 为空并带上签名状态头
  if (!filePath.startsWith(MEDIA_ROOT + path.sep)) {
    return forbidden("INVALID");
  }

  // 媒体流只认短时 HMAC 签名：缺 expires/sig、签名不匹配或过期一律 403。
  // 签名载荷为 videoId:expires:media_version，版本号取自 Video.media_version 列。
  // 先做无 DB 的廉价拒绝，避免未签名请求也能触发一次查询。
  const requestUrl = new URL(request.url);
  const expiresRaw = requestUrl.searchParams.get("expires");
  const sigRaw = requestUrl.searchParams.get("sig");
  if (!expiresRaw || !sigRaw) return forbidden("INVALID");

  // 隐藏、软删、转码未完成的视频对媒体层就是不存在，返回 404 且 no-store。
  // 上传目录就是 video.id；种子数据沿用 seed-01 这类目录名，因此按 URL 前缀反查。
  const mediaKey = segments[0];
  if (!mediaKey) return notFound();

  let mediaVersion = "0";
  // 头像目录不属于任何一条视频，按「文件名 = userId」反查账号，注销用户一律 404
  if (mediaKey === "avatars") {
    const owner = await prisma.user.findFirst({
      where: { avatarUrl: `/media/${segments.join("/")}`, isDeleted: false },
      select: { id: true },
    });
    if (!owner) return notFound();
  } else {
    const prefix = `/media/${mediaKey}/`;
    const video = await prisma.video.findFirst({
      where: {
        OR: [
          { id: mediaKey },
          { coverUrl: { contains: prefix } },
          { sources: { some: { url: { contains: prefix } } } },
        ],
      },
      select: { status: true, isHidden: true, isDeleted: true, mediaVersion: true },
    });
    if (!video || video.isHidden || video.isDeleted || video.status !== "published") {
      return notFound();
    }
    mediaVersion = String(video.mediaVersion);
  }

  const authFailure = verifyMediaSignature(requestUrl.pathname, expiresRaw, sigRaw, mediaVersion);
  if (authFailure) return forbidden(authFailure);

  let info;
  try {
    info = await stat(filePath);
  } catch {
    return notFound();
  }
  if (!info.isFile()) return notFound();

  const ext = path.extname(filePath).toLowerCase();
  const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";
  const cacheControl = IMAGE_EXTENSIONS.has(ext) ? IMAGE_CACHE_CONTROL : VIDEO_CACHE_CONTROL;
  const etag = `"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  const lastModified = new Date(Math.floor(info.mtimeMs / 1000) * 1000).toUTCString();

  // 条件请求：换封面后 mtime/size 变化 → ETag 变化 → 200 新内容；未变化 → 304 省流量。
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch) {
    if (etagMatches(ifNoneMatch, etag)) return notModified(etag, lastModified, cacheControl);
  } else {
    const ifModifiedSince = request.headers.get("if-modified-since");
    if (ifModifiedSince) {
      const since = Date.parse(ifModifiedSince);
      if (Number.isFinite(since) && Math.floor(info.mtimeMs / 1000) <= Math.floor(since / 1000)) {
        return notModified(etag, lastModified, cacheControl);
      }
    }
  }

  const range = request.headers.get("range");
  const ifRange = request.headers.get("if-range");
  // If-Range 不匹配（含日期形式）时按 RFC 回 200 全量，不返回 206
  const rangeAllowed = !ifRange || ifRange === etag;

  if (range && rangeAllowed && !range.includes(",")) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match) {
      const [, startRaw, endRaw] = match;
      if (!startRaw && !endRaw) return rangeNotSatisfiable(info.size);

      let start: number;
      let end: number;
      if (!startRaw) {
        // bytes=-N：最后 N 字节
        const suffix = Number(endRaw);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) return rangeNotSatisfiable(info.size);
        start = Math.max(0, info.size - suffix);
        end = info.size - 1;
      } else {
        start = Number(startRaw);
        end = endRaw ? Number(endRaw) : info.size - 1;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
          return rangeNotSatisfiable(info.size);
        }
        if (start >= info.size || start > end) return rangeNotSatisfiable(info.size);
        end = Math.min(end, info.size - 1);
      }

      const body = withBody
        ? (Readable.toWeb(createReadStream(filePath, { start, end })) as ReadableStream)
        : null;
      return new Response(body, {
        status: 206,
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(end - start + 1),
          "Content-Range": `bytes ${start}-${end}/${info.size}`,
          "Accept-Ranges": "bytes",
          "Cache-Control": cacheControl,
          ETag: etag,
          "Last-Modified": lastModified,
        },
      });
    }
  }

  const body = withBody ? (Readable.toWeb(createReadStream(filePath)) as ReadableStream) : null;
  return new Response(body, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(info.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": cacheControl,
      ETag: etag,
      "Last-Modified": lastModified,
    },
  });
}

export async function GET(request: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return serve(request, ctx, true);
}

export async function HEAD(request: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return serve(request, ctx, false);
}
