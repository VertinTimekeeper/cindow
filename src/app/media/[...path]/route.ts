import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { prisma } from "@/lib/db";
import { MEDIA_ROOT } from "@/lib/media";
import { verifyMediaSignature } from "@/lib/media-sign";

// 流式读取依赖 node:fs 的 createReadStream，必须固定在 Node 运行时，不能下放到 Edge
export const runtime = "nodejs";

// 带签名的媒体流：允许浏览器落盘，但每次使用前必须回源校验。
// 若给 max-age，签名过期/下架后浏览器仍能播放缓存片段（台账 §3 登记的矛盾），
// 所以视频、音频、字幕统一 no-cache，只有能靠 URL 变化区分版本的小文件才给 max-age。
const STREAM_CACHE_CONTROL = "private, no-cache, no-transform";
// 封面 URL 的签名包含 media_version，换图后签名变化 → URL 变化 → 缓存键变化，
// 因此可以给较长 max-age；但实际值会被签名剩余寿命截断（见 cacheControlFor）。
const COVER_MAX_AGE_SECONDS = 86_400;
const NO_STORE = "no-store";
const IMAGE_EXTENSIONS = new Set([".webp", ".jpg", ".jpeg", ".png"]);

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

function etagMatches(header: string, etag: string): boolean {
  return header
    .split(",")
    .map((item) => item.trim())
    .some((item) => item === "*" || item === etag || item === `W/${etag}`);
}

/**
 * Next 的 route handler 出口会把 Web Response 上的 content-length 一律删掉
 * （它假设 body 可能被 fetch 透明解压），HEAD 因此拿不到资源长度。
 * 我们的正文是自己控制的本地文件，长度精确，所以只给 HEAD 补一个 Node 仍能识别的键名；
 * HEAD 不写正文，不存在与压缩/分块冲突的 framing 风险。
 */
function withHeadLength(response: Response, length: number): Response {
  const headers = response.headers;
  const proxied = new Proxy(headers, {
    get(target, property) {
      if (property === "forEach") {
        return (callback: (value: string, key: string, parent: Headers) => void, thisArg?: unknown) => {
          target.forEach(callback, thisArg);
          callback(String(length), "Content-Length", target);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  Object.defineProperty(response, "headers", { value: proxied, configurable: true });
  return response;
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
      "Accept-Ranges": "bytes",
      "Cache-Control": NO_STORE,
    },
  });
}

/**
 * 图片按签名剩余寿命给 max-age：签名只对被签的那一段时间有效，
 * 缓存时间超过它就会拿到一个「已过期但仍被浏览器直接复用」的资源。
 */
function cacheControlFor(ext: string, expiresSec: number): string {
  if (!IMAGE_EXTENSIONS.has(ext)) return STREAM_CACHE_CONTROL;
  const remaining = Math.max(0, expiresSec - Math.floor(Date.now() / 1000));
  return `private, max-age=${Math.min(COVER_MAX_AGE_SECONDS, remaining)}, no-transform`;
}

type RangeResult = { start: number; end: number } | "unsatisfiable" | null;

/**
 * 只支持单段范围。
 * - 语法不合法、或多段范围（bytes=0-1,4-5）：返回 null，按 RFC 忽略 Range 回 200 整文件，
 *   不报错，播放器至少还能整段拉取。
 * - 语法合法但落在文件外（start >= size、-0、倒序）：返回 "unsatisfiable"，回 416。
 */
function parseSingleRange(rangeHeader: string, size: number): RangeResult {
  if (rangeHeader.includes(",")) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return null;

  const [, startRaw, endRaw] = match;
  // 形如 bytes=- 既没有起点也没有终点，语法无效，忽略 Range
  if (!startRaw && !endRaw) return null;

  let start: number;
  let end: number;
  if (!startRaw) {
    // bytes=-N：最后 N 字节
    const suffix = Number(endRaw);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return "unsatisfiable";
    if (size === 0) return "unsatisfiable";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startRaw);
    end = endRaw ? Number(endRaw) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return "unsatisfiable";
    if (start >= size || start > end) return "unsatisfiable";
    end = Math.min(end, size - 1);
  }

  return { start, end };
}

/**
 * If-Range 只接受强校验器：ETag 必须完全一致；HTTP-date 允许在资源未改动时继续返回 206。
 * 弱 ETag 或无法解析的值一律视为不匹配，回退 200 全量（安全方向，不会拼出错误的片段）。
 */
function ifRangeAllows(value: string, etag: string, mtimeMs: number): boolean {
  const validator = value.trim();
  if (validator.startsWith("W/")) return false;
  if (validator.startsWith('"')) return validator === etag;
  const date = Date.parse(validator);
  if (!Number.isFinite(date)) return false;
  return Math.floor(mtimeMs / 1000) * 1000 <= date;
}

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

  // 文件不存在（含目录、断链）一律 404，不能把 stat 的异常漏成 500
  let info;
  try {
    info = await stat(filePath);
  } catch {
    return notFound();
  }
  if (!info.isFile()) return notFound();

  const ext = path.extname(filePath).toLowerCase();
  const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";
  const cacheControl = cacheControlFor(ext, Number(expiresRaw));
  // 强 ETag：size + mtime，换源/换封面后必然变化
  const etag = `"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  const lastModified = new Date(Math.floor(info.mtimeMs / 1000) * 1000).toUTCString();

  // 条件请求：If-None-Match 优先于 If-Modified-Since；
  // 命中就 304，不返回正文，也不带 Content-Length。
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
  const rangeAllowed = !ifRange || ifRangeAllows(ifRange, etag, info.mtimeMs);

  if (range && rangeAllowed) {
    const parsed = parseSingleRange(range, info.size);
    if (parsed === "unsatisfiable") return rangeNotSatisfiable(info.size);
    if (parsed) {
      const { start, end } = parsed;
      const body = withBody
        ? (Readable.toWeb(createReadStream(filePath, { start, end })) as ReadableStream)
        : null;
      const response = new Response(body, {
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
      return withBody ? response : withHeadLength(response, end - start + 1);
    }
  }

  // 未带 Range、Range 被忽略（多段/语法错）或 If-Range 不匹配：整文件 200
  const body = withBody ? (Readable.toWeb(createReadStream(filePath)) as ReadableStream) : null;
  const response = new Response(body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(info.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": cacheControl,
      ETag: etag,
      "Last-Modified": lastModified,
    },
  });
  return withBody ? response : withHeadLength(response, info.size);
}

export async function GET(request: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return serve(request, ctx, true);
}

// HEAD 与 GET 走同一套鉴权/范围计算，只是不读文件、不返回正文
export async function HEAD(request: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return serve(request, ctx, false);
}
