import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { authSecret } from "./auth-secret";
import { prisma } from "./db";
import { describeUserAgent } from "./session-device";

/**
 * 登录设备（会话）列表与撤销。
 *
 * 安全前提：Session.id 本身就是放在 httpOnly Cookie 里的登录令牌，绝不返回给前端。
 * 列表只回一个由 AUTH_SECRET 派生的不可逆 handle，撤销时再按 handle 反查本人会话行；
 * 这样即使列表接口被跨站读取，也拿不到别的设备的登录凭据。
 * 会话表记录签发时的 User-Agent 与客户端 IP，列表据此给出设备标签；
 * 更早的会话没有这两列，回落成「未知设备」。
 */

/** 与 src/lib/auth.ts 的 SESSION_COOKIE 保持一致；改 Cookie 名时两处必须同时改 */
const SESSION_COOKIE = "cindow_session";

/** 一次最多展示的会话数；超出的旧会话仍可被「退出其他设备」整体撤销 */
const MAX_LISTED_SESSIONS = 50;

export type AccountSessionView = {
  /** 派生 handle，不是 Cookie 令牌本身 */
  handle: string;
  createdAt: Date;
  expiresAt: Date;
  current: boolean;
  /** 签发时的原始 User-Agent；历史会话为 null */
  userAgent: string | null;
  /** 签发时的客户端 IP；历史会话为 null */
  ip: string | null;
  /** 由 User-Agent 折叠出的粗粒度设备标签，可直接展示 */
  deviceLabel: string;
};

function handleOf(sessionId: string): string {
  return createHmac("sha256", authSecret())
    .update(`session:${sessionId}`)
    .digest("base64url")
    .slice(0, 22);
}

/** 当前请求携带的会话令牌；未登录为 null */
export async function currentSessionToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(SESSION_COOKIE)?.value ?? null;
}

export async function listAccountSessions(userId: string): Promise<AccountSessionView[]> {
  const token = await currentSessionToken();
  const rows = await prisma.session.findMany({
    where: { userId, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    take: MAX_LISTED_SESSIONS,
    select: { id: true, createdAt: true, expiresAt: true, userAgent: true, ip: true },
  });

  return rows.map((row) => ({
    handle: handleOf(row.id),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    current: row.id === token,
    userAgent: row.userAgent,
    ip: row.ip,
    deviceLabel: describeUserAgent(row.userAgent),
  }));
}

/**
 * 按 handle 撤销本人的一条会话。返回是否真的删掉了行。
 * 条件里同时带 userId，handle 猜测或跨账号碰撞都不会影响到别人的会话。
 */
export async function revokeAccountSession(userId: string, handle: string): Promise<boolean> {
  if (!handle) return false;

  const rows = await prisma.session.findMany({
    where: { userId, expiresAt: { gt: new Date() } },
    select: { id: true },
  });
  const target = rows.find((row) => handleOf(row.id) === handle);
  if (!target) return false;

  const result = await prisma.session.deleteMany({ where: { id: target.id, userId } });
  return result.count > 0;
}

/** 撤销除当前设备外的全部会话（改密、丢失设备时的常用动作） */
export async function revokeOtherAccountSessions(userId: string): Promise<number> {
  const token = await currentSessionToken();
  const result = await prisma.session.deleteMany({
    where: token ? { userId, id: { not: token } } : { userId },
  });
  return result.count;
}
