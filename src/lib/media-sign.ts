import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { prisma } from "./db";
import { thumbUrl } from "./format";
import {
  MEDIA_SIGNATURE_BUCKET_SECONDS,
  MEDIA_SIGNATURE_TTL_SECONDS,
} from "./constants/media";

export type MediaAuthFailure = "INVALID" | "EXPIRED";

type MediaKeys = { primary: string; secondary: string | null };

const KEY_FILE_CACHE_MS = 60_000;
let cachedKeys: { keys: MediaKeys | null; loadedAt: number } | null = null;

/**
 * 主副双钥，先主后副。密钥来源优先级：
 * 1. MEDIA_KEYS_FILE（默认 /var/data/cindow/secrets/media_keys.json，形如 {"primary":"...","secondary":"..."}）
 * 2. 环境变量 MEDIA_SIGNING_KEY_PRIMARY / MEDIA_SIGNING_KEY_SECONDARY
 * 文件按 60 秒缓存读取结果，轮换密钥不需要重启进程。
 */
function loadKeys(): MediaKeys | null {
  if (cachedKeys && Date.now() - cachedKeys.loadedAt < KEY_FILE_CACHE_MS) {
    return cachedKeys.keys;
  }

  let primary = process.env.MEDIA_SIGNING_KEY_PRIMARY?.trim() ?? "";
  let secondary = process.env.MEDIA_SIGNING_KEY_SECONDARY?.trim() ?? "";

  const keyFile = process.env.MEDIA_KEYS_FILE ?? "/var/data/cindow/secrets/media_keys.json";
  try {
    const parsed = JSON.parse(readFileSync(keyFile, "utf8")) as {
      primary?: unknown;
      secondary?: unknown;
    };
    if (typeof parsed.primary === "string" && parsed.primary.trim()) primary = parsed.primary.trim();
    if (typeof parsed.secondary === "string" && parsed.secondary.trim()) {
      secondary = parsed.secondary.trim();
    }
  } catch {
    // 文件不存在或格式错误时回退到环境变量；两者都没有则视为未配置
  }

  const keys = primary ? { primary, secondary: secondary || null } : null;
  cachedKeys = { keys, loadedAt: Date.now() };
  return keys;
}

/** 只保留路径部分，去掉查询串与 hash，作为签名覆盖面的规范化输入 */
export function canonicalMediaPath(input: string): string {
  return new URL(input, "http://media.local").pathname;
}

/** 媒体路径的第一段就是视频主键；上传目录统一用 video.id，种子数据沿用 seed-01 这类目录名 */
export function mediaKeyFromPath(input: string): string | null {
  const match = /^\/media\/([^/]+)\//.exec(canonicalMediaPath(input));
  return match?.[1] ?? null;
}

/**
 * media_version 取自 Video 列，不再用路径哈希兜底：
 * 同一路径原地覆盖内容时必须靠列自增让旧签名失效（见 lib/media-sign 的签名载荷）。
 * 头像不属于视频，固定用 "0"：换头像不改路径，旧签名继续有效是有意为之。
 */
export async function mediaVersionForPath(input: string): Promise<string | null> {
  const pathname = canonicalMediaPath(input);
  const mediaKey = mediaKeyFromPath(pathname);
  if (!mediaKey) return null;
  if (mediaKey === "avatars") return "0";

  const prefix = `/media/${mediaKey}/`;
  const video = await prisma.video.findFirst({
    where: {
      OR: [
        { id: mediaKey },
        { coverUrl: { contains: prefix } },
        { sources: { some: { url: { contains: prefix } } } },
      ],
    },
    select: { mediaVersion: true },
  });
  return video ? String(video.mediaVersion) : null;
}

/** expires 按 B 量化后加 TTL，同一时间桶内重复取 token 得到相同过期时间 */
export function mediaExpiresAt(nowMs: number = Date.now()): number {
  const nowSec = Math.floor(nowMs / 1000);
  return Math.floor(nowSec / MEDIA_SIGNATURE_BUCKET_SECONDS) * MEDIA_SIGNATURE_BUCKET_SECONDS +
    MEDIA_SIGNATURE_TTL_SECONDS;
}

function hmac(payload: string, key: string): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

function signaturePayload(pathname: string, expires: number, version: string): string | null {
  const mediaKey = mediaKeyFromPath(pathname);
  if (!mediaKey) return null;
  return `${mediaKey}:${expires}:${version}`;
}

/** 恒定时间比较；长度不同时也做一次等长比较，避免提前返回泄露长度信息 */
function safeEqual(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * 为媒体路径生成签名 URL。路径不含查询串，参数顺序固定为 expires、sig。
 * 未配置密钥、路径不在 /media/{key}/ 下、或视频不存在时抛错，调用方不得回退到无签名 URL。
 */
export async function signMediaUrl(
  input: string,
  expires: number = mediaExpiresAt(),
  /**
   * 已知 media_version 时直接传入，跳过 mediaVersionForPath 的按路径回查。
   * 列表页一次查出整批稿件版本后批量签名，避免每条封面各打一次库（N+1）。
   */
  versionOverride?: string,
): Promise<string> {
  const keys = loadKeys();
  if (!keys) throw new Error("MEDIA_SIGNING_KEY_MISSING");
  const pathname = canonicalMediaPath(input);
  const version = versionOverride ?? (await mediaVersionForPath(pathname));
  if (version === null) throw new Error("MEDIA_PATH_INVALID");
  const payload = signaturePayload(pathname, expires, version);
  if (!payload) throw new Error("MEDIA_PATH_INVALID");
  const sig = hmac(payload, keys.primary);
  return `${pathname}?expires=${expires}&sig=${sig}`;
}

/** 头像等无版本概念的路径使用：版本固定 "0"，密钥缺失时返回 null */
export function trySignMediaUrl(input: string): string | null {
  try {
    const keys = loadKeys();
    if (!keys) return null;
    const pathname = canonicalMediaPath(input);
    const expires = mediaExpiresAt();
    const payload = signaturePayload(pathname, expires, "0");
    if (!payload) return null;
    const sig = hmac(payload, keys.primary);
    return `${pathname}?expires=${expires}&sig=${sig}`;
  } catch {
    return null;
  }
}

/**
 * 封面统一签 thumb 版本；签名失败返回 null。
 * 传 mediaVersion 时不再按路径回查数据库，供列表批量签名使用。
 */
export async function signedThumbUrl(
  coverUrl: string | null,
  mediaVersion?: number,
): Promise<string | null> {
  const target = thumbUrl(coverUrl) ?? coverUrl;
  if (!target) return null;
  try {
    return await signMediaUrl(
      target,
      mediaExpiresAt(),
      mediaVersion === undefined ? undefined : String(mediaVersion),
    );
  } catch {
    return null;
  }
}

/**
 * 校验媒体请求：
 * - 缺参数 / 格式不对 / 路径不合法 / 签名不匹配 → INVALID
 * - 签名有效但已过期 → EXPIRED
 * - 通过 → null
 * 先验签再判过期，避免伪造签名套取过期状态。
 */
export function verifyMediaSignature(
  pathname: string,
  expiresRaw: string | null,
  sig: string | null,
  version: string,
): MediaAuthFailure | null {
  if (!expiresRaw || !sig || !/^\d+$/.test(expiresRaw)) return "INVALID";
  const expires = Number(expiresRaw);
  if (!Number.isSafeInteger(expires)) return "INVALID";

  const keys = loadKeys();
  if (!keys) return "INVALID";

  const payload = signaturePayload(pathname, expires, version);
  if (!payload) return "INVALID";

  const primaryOk = safeEqual(hmac(payload, keys.primary), sig);
  const secondaryOk =
    !primaryOk && keys.secondary
      ? safeEqual(hmac(payload, keys.secondary), sig)
      : false;

  if (!primaryOk && !secondaryOk) return "INVALID";
  if (expires * 1000 <= Date.now()) return "EXPIRED";
  return null;
}
