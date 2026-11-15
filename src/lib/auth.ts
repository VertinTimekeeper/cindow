import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "./db";
import { noteLogUserId } from "./log";

const SESSION_COOKIE = "cindow_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// 滑动续期节流：会话剩余寿命少于 29 天（即上次签发/续期已过 24 小时）时才续
const SESSION_RENEW_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type SessionUser = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  role: string;
};

function cookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  };
}

/**
 * 登录成功时签发新 token，并删掉请求里带的旧 session 行（防会话固定）。
 * 登录成功即生成新 session token 并删旧行（台账「会话模型」）。
 */
export async function createSession(userId: string): Promise<string> {
  const store = await cookies();
  const previous = store.get(SESSION_COOKIE)?.value;
  if (previous) {
    await prisma.session.deleteMany({ where: { id: previous } });
  }

  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await prisma.session.create({ data: { id: token, userId, expiresAt } });

  store.set(SESSION_COOKIE, token, cookieOptions(expiresAt));
  return token;
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await prisma.session.deleteMany({ where: { id: token } });
  }
  store.delete(SESSION_COOKIE);
}

/** 读取当前登录用户；未登录返回 null。只读，可安全用于 Server Component */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { id: token },
    include: { user: true },
  });

  if (!session) return null;
  // 已注销账号的会话一律视为无效：注销流程会删行，这里是数据库层面的兜底
  if (session.user.isDeleted) {
    await prisma.session.deleteMany({ where: { id: token } }).catch(() => {});
    return null;
  }
  if (session.expiresAt.getTime() < Date.now()) {
    await prisma.session.delete({ where: { id: token } }).catch(() => {});
    return null;
  }

  // 30 天滑动续期，节流 24 小时；续期响应必须同时重发 Set-Cookie。
  // Server Component 的 cookie store 只读，set 会抛错，此时跳过本次续期。
  const renewAt = session.expiresAt.getTime() - SESSION_TTL_MS + SESSION_RENEW_INTERVAL_MS;
  if (Date.now() >= renewAt) {
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    try {
      store.set(SESSION_COOKIE, token, cookieOptions(expiresAt));
      await prisma.session.update({ where: { id: token }, data: { expiresAt } });
    } catch {
      // 只读上下文：保留原会话，等下一次 Route Handler 请求再续
    }
  }

  // 让同一请求的完成日志自动带上 userId；没有日志上下文时是空操作
  noteLogUserId(session.user.id);

  return {
    id: session.user.id,
    username: session.user.username,
    displayName: session.user.displayName,
    avatarUrl: session.user.avatarUrl,
    role: session.user.role,
  };
}

export class UnauthorizedError extends Error {
  constructor() {
    super("unauthorized");
  }
}

export class ForbiddenError extends Error {
  constructor() {
    super("forbidden");
  }
}

/** 需要登录的接口用它守门；未登录抛 UnauthorizedError，由调用方转 401 */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new UnauthorizedError();
  return user;
}

/** 管理操作守门：未登录 401、非 ADMIN 403 */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "ADMIN") throw new ForbiddenError();
  return user;
}
