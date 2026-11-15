import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

/**
 * 登录挑战与「待绑定密钥」都用短时签名 cookie 承载。
 *
 * 为什么不建表：本轮 schema 只允许加偏好字段与 MFA 列，不新增表；挑战本身 5 分钟过期，
 * 载荷里带 nonce，签名密钥是 AUTH_SECRET，改不动也伪造不了。
 * 已知取舍：无状态签名无法严格「一次性」，凭挑战 cookie 在 5 分钟内可重放，
 * 但重放只能换到同一个用户的新会话，且成功校验后 cookie 会被删掉。若日后要求严格一次性，
 * 需要给挑战加一张表或引入 Redis —— 这是需要拍板的点。
 */
const CHALLENGE_COOKIE = "cindow_mfa_challenge";
const PENDING_COOKIE = "cindow_mfa_pending";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const PENDING_TTL_MS = 10 * 60 * 1000;

const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const RECOVERY_LENGTH = 12;
export const RECOVERY_CODE_COUNT = 8;

let warnedAboutDevKey = false;

function signingKey(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (secret && secret.length > 0) return Buffer.from(secret, "utf8");
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET 未配置：生产环境无法签发 MFA 挑战");
  }
  if (!warnedAboutDevKey) {
    warnedAboutDevKey = true;
    console.warn("[mfa] 未配置 AUTH_SECRET，使用仅限本地的固定密钥");
  }
  return Buffer.from("cindow-dev-only-insecure-auth-secret", "utf8");
}

function signToken(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const mac = createHmac("sha256", signingKey()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

function readToken(token: string | undefined, kind: string): Record<string, unknown> | null {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;

  const expected = Buffer.from(createHmac("sha256", signingKey()).update(body).digest("base64url"));
  const actual = Buffer.from(mac);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    if (payload.k !== kind) return null;
    if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    if (typeof payload.u !== "string" || !payload.u) return null;
    return payload;
  } catch {
    return null;
  }
}

function baseCookie(maxAgeMs: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(maxAgeMs / 1000),
  };
}

/** 密码通过但用户开了两步验证：发挑战，不建会话 */
export async function issueChallenge(userId: string): Promise<void> {
  const store = await cookies();
  const token = signToken({
    k: "challenge",
    u: userId,
    n: randomInt(1, 2 ** 31).toString(36) + Date.now().toString(36),
    exp: Date.now() + CHALLENGE_TTL_MS,
  });
  store.set(CHALLENGE_COOKIE, token, baseCookie(CHALLENGE_TTL_MS));
}

export async function readChallenge(): Promise<string | null> {
  const store = await cookies();
  const payload = readToken(store.get(CHALLENGE_COOKIE)?.value, "challenge");
  return payload ? (payload.u as string) : null;
}

export async function clearChallenge(): Promise<void> {
  const store = await cookies();
  store.delete(CHALLENGE_COOKIE);
}

/** 绑定流程中暂存密钥：校验通过前不落库，避免库里留下半成品密钥 */
export async function issuePendingSecret(userId: string, secret: string): Promise<void> {
  const store = await cookies();
  const token = signToken({ k: "pending", u: userId, s: secret, exp: Date.now() + PENDING_TTL_MS });
  store.set(PENDING_COOKIE, token, baseCookie(PENDING_TTL_MS));
}

export async function readPendingSecret(userId: string): Promise<string | null> {
  const store = await cookies();
  const payload = readToken(store.get(PENDING_COOKIE)?.value, "pending");
  if (!payload || payload.u !== userId || typeof payload.s !== "string") return null;
  return payload.s;
}

export async function clearPendingSecret(): Promise<void> {
  const store = await cookies();
  store.delete(PENDING_COOKIE);
}

function randomRecoveryCode(): string {
  let raw = "";
  for (let i = 0; i < RECOVERY_LENGTH; i += 1) {
    raw += RECOVERY_ALPHABET[randomInt(0, RECOVERY_ALPHABET.length)];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

/** 恢复码只存 HMAC 哈希（密钥是 AUTH_SECRET），库泄露也换不回明文 */
export function hashRecoveryCode(code: string): string {
  const normalized = code.replace(/[\s-]+/g, "").toUpperCase();
  return createHmac("sha256", signingKey()).update(normalized).digest("hex");
}

export function generateRecoveryCodes(): { plain: string[]; hashes: string[] } {
  const plain = Array.from({ length: RECOVERY_CODE_COUNT }, () => randomRecoveryCode());
  return { plain, hashes: plain.map(hashRecoveryCode) };
}

/** 命中则返回剩余哈希；没命中返回 null。命中即作废 */
export function consumeRecoveryCode(hashes: string[], code: string): string[] | null {
  const target = Buffer.from(hashRecoveryCode(code));
  let hit = -1;
  for (let i = 0; i < hashes.length; i += 1) {
    const candidate = Buffer.from(hashes[i]);
    if (candidate.length === target.length && timingSafeEqual(candidate, target)) hit = i;
  }
  if (hit === -1) return null;
  return hashes.filter((_, i) => i !== hit);
}
