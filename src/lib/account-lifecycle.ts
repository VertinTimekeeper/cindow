import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { hashPassword, verifyPassword } from "./password";
import { consumeRecoveryCode } from "./mfa";
import { verifyTotp } from "./totp";
import { writeAudit } from "./audit";
import { logger } from "./log";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  validateNewPassword,
} from "./password-policy";

export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, validateNewPassword };

/**
 * 账号生命周期：自助改密与注销。
 *
 * 口径来源：
 * - ADR-0001：改密一律 `DELETE FROM sessions`，不保留其他设备会话。
 * - docs/legal/privacy.md §6/§8.3 与 docs/legal/data-compliance.md §6.1：
 *   注销时软删账号行，保留原邮箱、用户名；清除密码哈希、显示名、角色、TOTP、恢复码、
 *   播放/隐私偏好与硬币余额；清空会话、观看历史、收藏、点赞、投币；公开内容（视频、评论、弹幕）转到「已注销用户」墓碑账号。
 * - 关系行删除的同时回退 Video 上的冗余计数（likeCount / favoriteCount / coinCount），
 *   否则视频卡片会永久显示偏高的数字（见 docs/data-integrity.md §1.2）。
 * - decisions.md「用户行在删号后的形态」：邮箱唯一性由 `WHERE is_deleted = false` 的部分唯一索引保证。
 *
 * 文档未定义「注销冷却期」，因此这里不实现冷却或恢复窗口；注销是即时生效的不可逆操作。
 * 通知只清空 recipientId 为自己的行；自己作为 actor 触发的他人通知保留，读取侧会显示「已注销用户」。
 * schema 中不存在 upload_strikes / can_upload 字段，这部分保留标记无法在当前模型上表达。
 */

const TOMBSTONE_ID = "system_deleted_user";
export const TOMBSTONE_USERNAME = "deleted_user";
export const TOMBSTONE_EMAIL = "deleted-user@cindow.invalid";
const TOMBSTONE_DISPLAY_NAME = "已注销用户";

export type ChangePasswordResult =
  | { status: "ok"; sessionsRevoked: number }
  | { status: "invalid_password" }
  | { status: "not_found" };

export type DeleteAccountResult =
  | {
      status: "ok";
      sessionsRevoked: number;
      transferred: { videos: number; comments: number; danmaku: number };
    }
  | { status: "invalid_password" }
  | { status: "invalid_code" }
  | { status: "confirm_mismatch" }
  | { status: "not_found" };

export async function changePassword(opts: {
  userId: string;
  currentPassword: string;
  newPassword: string;
}): Promise<ChangePasswordResult> {
  const user = await prisma.user.findFirst({
    where: { id: opts.userId, isDeleted: false },
    select: { id: true, passwordHash: true },
  });
  if (!user) return { status: "not_found" };

  if (!(await verifyPassword(opts.currentPassword, user.passwordHash))) {
    return { status: "invalid_password" };
  }

  const passwordHash = await hashPassword(opts.newPassword);
  const [, revoked] = await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
    // ADR-0001：改密删除该用户全部 session 行，不保留其他设备会话
    prisma.session.deleteMany({ where: { userId: user.id } }),
  ]);

  return { status: "ok", sessionsRevoked: revoked.count };
}

async function ensureTombstoneUser(tx: Prisma.TransactionClient) {
  // 先按保留用户名找：兼容已经被旧逻辑创建过的墓碑行
  const existing = await tx.user.findFirst({
    where: { username: TOMBSTONE_USERNAME },
    select: { id: true },
  });
  if (existing) return existing;

  // 新墓碑用固定主键，避免并发注销时重复创建；用户名本身也已由建号脚本保留
  return tx.user.upsert({
    where: { id: TOMBSTONE_ID },
    update: {},
    create: {
      id: TOMBSTONE_ID,
      email: TOMBSTONE_EMAIL,
      username: TOMBSTONE_USERNAME,
      displayName: TOMBSTONE_DISPLAY_NAME,
      // 空哈希不是合法 scrypt 串，verifyPassword 永远返回 false，墓碑账号无法登录
      passwordHash: "",
      role: "USER",
      bio: null,
      avatarUrl: null,
    },
    select: { id: true },
  });
}

/**
 * 按 videoId 汇总被删除的关系行。likes / favorites 每行权重 1，coins 用 amount。
 */
function tallyByVideo<T extends { videoId: string }>(
  rows: T[],
  weight: (row: T) => number = () => 1,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of rows) {
    out.set(row.videoId, (out.get(row.videoId) ?? 0) + weight(row));
  }
  return out;
}

/**
 * 回退 Video 上的冗余计数。
 * `GREATEST(..., 0)` 在数据库侧原子求值：既不会把计数减成负数（历史脏数据兜底），
 * 也不会覆盖同一事务外并发写入的点赞/收藏增量。
 */
async function rollbackVideoCounter(
  tx: Prisma.TransactionClient,
  column: "likeCount" | "favoriteCount" | "coinCount",
  deltas: Map<string, number>,
) {
  const ident = Prisma.raw(`"${column}"`);
  for (const [videoId, delta] of deltas) {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "Video"
      SET ${ident} = GREATEST(${ident} - ${delta}::int, 0)
      WHERE "id" = ${videoId}
    `);
  }
}

/**
 * 注销账号。调用方必须先通过 requireUser 确认当前会话，并传入密码与（开启 MFA 时的）动态码/恢复码。
 * 身份验证口径按 data-compliance.md §6.1：当前登录会话 + 密码 + TOTP 动态码或恢复码。
 */
export async function deleteAccount(opts: {
  userId: string;
  password: string;
  code?: string;
  confirmUsername: string;
  actorLabel: string;
}): Promise<DeleteAccountResult> {
  const user = await prisma.user.findFirst({
    where: { id: opts.userId, isDeleted: false },
    select: {
      id: true,
      username: true,
      passwordHash: true,
      totpEnabled: true,
      totpSecret: true,
      recoveryCodeHashes: true,
    },
  });
  if (!user) return { status: "not_found" };
  if (opts.confirmUsername !== user.username) return { status: "confirm_mismatch" };

  if (!(await verifyPassword(opts.password, user.passwordHash))) {
    return { status: "invalid_password" };
  }

  if (user.totpEnabled) {
    const code = opts.code?.trim() ?? "";
    if (!code || !user.totpSecret) return { status: "invalid_code" };
    if (!verifyTotp(user.totpSecret, code)) {
      const remaining = await consumeRecoveryCode(user.recoveryCodeHashes, code);
      if (!remaining) return { status: "invalid_code" };
    }
  }

  const result = await prisma.$transaction(async (tx) => {
    const tombstone = await ensureTombstoneUser(tx);

    // 私有子表清空：会话、观看历史、收藏、点赞、投币、稍后再看、本人收到的通知。
    // upload_strikes / can_upload 在当前 schema 中不存在，见文件头说明。
    const sessions = await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.watchHistory.deleteMany({ where: { userId: user.id } });

    // 点赞 / 收藏 / 投币：用 DELETE ... RETURNING 一次拿到真正被删掉的行，
    // 再按行回退 Video 的冗余计数。并发或重复注销时，只有抢到行锁的那笔事务能返回行，
    // 后到的事务删到 0 行、也就不会二次扣减。
    const likes = await tx.$queryRaw<Array<{ videoId: string }>>(Prisma.sql`
      DELETE FROM "VideoLike" WHERE "userId" = ${user.id} RETURNING "videoId"
    `);
    const favorites = await tx.$queryRaw<Array<{ videoId: string }>>(Prisma.sql`
      DELETE FROM "Favorite" WHERE "userId" = ${user.id} RETURNING "videoId"
    `);
    const coins = await tx.$queryRaw<Array<{ videoId: string; amount: number }>>(Prisma.sql`
      DELETE FROM "Coin" WHERE "userId" = ${user.id} RETURNING "videoId", "amount"
    `);

    await rollbackVideoCounter(tx, "likeCount", tallyByVideo(likes));
    await rollbackVideoCounter(tx, "favoriteCount", tallyByVideo(favorites));
    await rollbackVideoCounter(tx, "coinCount", tallyByVideo(coins, (row) => row.amount));

    await tx.watchLater.deleteMany({ where: { userId: user.id } });
    await tx.notification.deleteMany({ where: { recipientId: user.id } });

    // 公开内容保留，身份转到墓碑账号（视频、评论、弹幕）
    const videos = await tx.video.updateMany({
      where: { authorId: user.id },
      data: { authorId: tombstone.id },
    });
    const comments = await tx.comment.updateMany({
      where: { userId: user.id },
      data: { userId: tombstone.id },
    });
    const danmaku = await tx.danmaku.updateMany({
      where: { userId: user.id },
      data: { userId: tombstone.id },
    });

    // 账号行只软删、永不物理删除：保留原邮箱、用户名与注册时间，其余身份、凭据与偏好清除
    // （偏好与硬币余额不属于需要追责保留的字段，见 docs/legal/handoff-compliance-audit.md H2）
    await tx.user.update({
      where: { id: user.id },
      data: {
        isDeleted: true,
        passwordHash: "",
        displayName: "",
        avatarUrl: null,
        bio: null,
        role: "USER",
        totpEnabled: false,
        totpSecret: null,
        recoveryCodeHashes: [],
        mfaFailedAttempts: 0,
        mfaLockedUntil: null,
        coinBalance: 0,
        historyEnabled: false,
        defaultQuality: "auto",
        autoplayNext: false,
        danmakuEnabled: false,
      },
    });

    return {
      sessionsRevoked: sessions.count,
      transferred: {
        videos: videos.count,
        comments: comments.count,
        danmaku: danmaku.count,
      },
    };
  });

  try {
    await writeAudit({
      action: "account.delete",
      source: "api",
      actorId: user.id,
      actorLabel: opts.actorLabel,
      targetId: user.id,
      targetUsername: user.username,
      reason: "self-service account deletion",
      changed: true,
      sessionsRevoked: result.sessionsRevoked,
    });
  } catch (error) {
    // 账号已在事务中注销；审计落盘失败不能反过来告诉用户「注销失败」
    logger.error("account.delete.audit.failed", { userId: user.id, error });
  }

  return { status: "ok", ...result };
}
