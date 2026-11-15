import { prisma } from "./db";
import { writeAudit } from "./audit";
import { hashPassword } from "./password";
import { generateRecoveryCodes } from "./mfa";
import { resetMfaForUser, type ResetActor, type ResetResult } from "./mfa-reset";
import { PASSWORD_MAX_LENGTH, validateNewPassword } from "./password-policy";
import { TOMBSTONE_EMAIL, TOMBSTONE_USERNAME } from "./account-lifecycle";

/**
 * 管理员侧的账号恢复动作：建号、改密、重置 TOTP、重发恢复码。
 *
 * 全部由服务器本地脚本 scripts/admin-recover-user.ts 调用；不开放 HTTP 入口
 * （站内只保留「重置他人 MFA」一个管理员接口）。
 * 口径：
 * - 改密 / 重置 MFA / 重发恢复码后，一律删除该用户全部 Session 行（ADR-0001）。
 * - 每一步都写一条 JSONL 审计（操作者、对象、原因、是否改动、撤销会话数）。
 * - 已注销账号（isDeleted）不可被恢复，按「找不到」处理。
 */

export type AdminActor = ResetActor;

export type CreateUserInput = {
  email: string;
  username: string;
  displayName?: string;
  password: string;
  role?: "USER" | "ADMIN";
  reason: string;
  actor: AdminActor;
};

export type CreateUserResult =
  | { status: "ok"; user: { id: string; email: string; username: string; displayName: string; role: string } }
  | { status: "invalid_password"; message: string }
  | { status: "invalid_email" }
  | { status: "invalid_username" }
  | { status: "reserved" }
  | { status: "email_taken" }
  | { status: "username_taken" };

export type SetPasswordResult =
  | { status: "ok"; userId: string; username: string; sessionsRevoked: number }
  | { status: "not_found" }
  | { status: "invalid_password"; message: string };

export type ReissueRecoveryCodesResult =
  | { status: "ok"; userId: string; username: string; codes: string[]; sessionsRevoked: number }
  | { status: "not_found" }
  | { status: "mfa_disabled" };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[a-z0-9_-]{3,32}$/;
const DISPLAY_NAME_MAX = 40;

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export async function adminCreateUser(input: CreateUserInput): Promise<CreateUserResult> {
  const email = normalizeEmail(input.email);
  const username = input.username.trim();
  const displayName = (input.displayName ?? "").trim() || username;

  if (!EMAIL_RE.test(email)) return { status: "invalid_email" };
  if (!USERNAME_RE.test(username) || displayName.length > DISPLAY_NAME_MAX) {
    return { status: "invalid_username" };
  }
  if (username === TOMBSTONE_USERNAME || email === TOMBSTONE_EMAIL) return { status: "reserved" };

  const invalid = validateNewPassword(input.password);
  if (invalid) return { status: "invalid_password", message: invalid };

  // 邮箱只检查未注销账号（部分唯一索引）；用户名仍是全局唯一（含已注销行）
  const [emailTaken, usernameTaken] = await Promise.all([
    prisma.user.findFirst({ where: { email, isDeleted: false }, select: { id: true } }),
    prisma.user.findFirst({ where: { username }, select: { id: true } }),
  ]);
  if (emailTaken) return { status: "email_taken" };
  if (usernameTaken) return { status: "username_taken" };

  const passwordHash = await hashPassword(input.password);
  const role = input.role ?? "USER";

  let created;
  try {
    created = await prisma.user.create({
      data: { email, username, displayName, passwordHash, role },
      select: { id: true, email: true, username: true, displayName: true, role: true },
    });
  } catch (error) {
    // 并发建号时以数据库约束为准
    if ((error as { code?: string })?.code === "P2002") return { status: "email_taken" };
    throw error;
  }

  await writeAudit({
    action: "user.create",
    source: input.actor.source,
    actorId: input.actor.id,
    actorLabel: input.actor.label,
    targetId: created.id,
    targetUsername: created.username,
    reason: input.reason,
    changed: true,
    sessionsRevoked: 0,
  });

  return { status: "ok", user: created };
}

export async function adminSetPassword(opts: {
  username: string;
  newPassword: string;
  actor: AdminActor;
  reason: string;
}): Promise<SetPasswordResult> {
  if (opts.newPassword.length > PASSWORD_MAX_LENGTH) {
    return { status: "invalid_password", message: `新密码不能超过 ${PASSWORD_MAX_LENGTH} 位` };
  }
  const invalid = validateNewPassword(opts.newPassword);
  if (invalid) return { status: "invalid_password", message: invalid };

  const target = await prisma.user.findFirst({
    where: { username: opts.username, isDeleted: false },
    select: { id: true, username: true, passwordHash: true },
  });
  if (!target) return { status: "not_found" };

  const passwordHash = await hashPassword(opts.newPassword);
  const [, revoked] = await prisma.$transaction([
    prisma.user.update({ where: { id: target.id }, data: { passwordHash } }),
    prisma.session.deleteMany({ where: { userId: target.id } }),
  ]);

  await writeAudit({
    action: "user.password.reset",
    source: opts.actor.source,
    actorId: opts.actor.id,
    actorLabel: opts.actor.label,
    targetId: target.id,
    targetUsername: target.username,
    reason: opts.reason,
    changed: true,
    sessionsRevoked: revoked.count,
  });

  return { status: "ok", userId: target.id, username: target.username, sessionsRevoked: revoked.count };
}

/** 重置两步验证：与站内 ADMIN 接口共用 src/lib/mfa-reset.ts 的清理逻辑与审计口径 */
export async function adminResetMfa(opts: {
  username: string;
  actor: AdminActor;
  reason: string;
}): Promise<ResetResult> {
  return resetMfaForUser(opts.username, opts.actor, opts.reason);
}

/**
 * 重发恢复码：只在两步验证已开启时有意义（关闭状态下登录没有第二步）。
 * 明文只在本函数返回时出现一次，调用方负责展示给操作者，不得写日志。
 */
export async function adminReissueRecoveryCodes(opts: {
  username: string;
  actor: AdminActor;
  reason: string;
}): Promise<ReissueRecoveryCodesResult> {
  const target = await prisma.user.findFirst({
    where: { username: opts.username, isDeleted: false },
    select: { id: true, username: true, totpEnabled: true },
  });
  if (!target) return { status: "not_found" };
  if (!target.totpEnabled) return { status: "mfa_disabled" };

  const { plain, hashes } = await generateRecoveryCodes();
  await prisma.user.update({ where: { id: target.id }, data: { recoveryCodeHashes: hashes } });
  const revoked = await prisma.session.deleteMany({ where: { userId: target.id } });

  await writeAudit({
    action: "mfa.recovery_codes.reissue",
    source: opts.actor.source,
    actorId: opts.actor.id,
    actorLabel: opts.actor.label,
    targetId: target.id,
    targetUsername: target.username,
    reason: opts.reason,
    changed: true,
    sessionsRevoked: revoked.count,
  });

  return {
    status: "ok",
    userId: target.id,
    username: target.username,
    codes: plain,
    sessionsRevoked: revoked.count,
  };
}
