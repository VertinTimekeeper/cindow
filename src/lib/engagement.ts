import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";

/**
 * 点赞与投币的写入路径。
 *
 * 计数口径见 PLAN.md §3.3：计数冗余在 Video 行上（不做每次 count(*)），
 * 写入时 +1/-1，因此并发正确性全靠「关系表的唯一键 + 条件更新」来兜底：
 * - 点赞：VideoLike 的主键是 (userId, videoId)，重复插入被 skipDuplicates 吃掉，
 *   只有真正插入成功的那一次才给 likeCount +1；同一用户重复点击永远只算一次。
 * - 投币：Coin 的唯一键是 (userId, videoId)，amount 上限 2；扣余额与加计数放在同一笔事务，
 *   任一步失败整笔回滚，不会出现「扣了币但没记到视频上」。
 */

export const COIN_PER_VIDEO_LIMIT = 2;

/** 该用户在这条视频上已经投满 2 枚 */
export class CoinLimitError extends Error {
  constructor() {
    super("coin limit reached");
  }
}

/** 余额不足，整笔投币回滚 */
export class InsufficientCoinsError extends Error {
  constructor() {
    super("insufficient coin balance");
  }
}

/**
 * 点赞。返回 liked 恒为 true；created 表示这次调用是否真的新增了关系行。
 * 重复调用/并发重复点击时 created=false，计数不变。
 */
export async function likeVideo(userId: string, videoId: string) {
  return prisma.$transaction(async (tx) => {
    const inserted = await tx.videoLike.createMany({
      data: [{ userId, videoId }],
      skipDuplicates: true,
    });

    if (inserted.count === 0) {
      const video = await tx.video.findUniqueOrThrow({
        where: { id: videoId },
        select: { likeCount: true },
      });
      return { liked: true, created: false, likeCount: video.likeCount };
    }

    const video = await tx.video.update({
      where: { id: videoId },
      data: { likeCount: { increment: 1 } },
      select: { likeCount: true },
    });
    return { liked: true, created: true, likeCount: video.likeCount };
  });
}

/** 取消点赞。没有点过时幂等返回，且不会把计数减成负数 */
export async function unlikeVideo(userId: string, videoId: string) {
  return prisma.$transaction(async (tx) => {
    const removed = await tx.videoLike.deleteMany({ where: { userId, videoId } });
    if (removed.count > 0) {
      // 计数可能因历史脏数据偏小，条件更新保证不会出现负数
      await tx.video.updateMany({
        where: { id: videoId, likeCount: { gt: 0 } },
        data: { likeCount: { decrement: 1 } },
      });
    }

    const video = await tx.video.findUniqueOrThrow({
      where: { id: videoId },
      select: { likeCount: true },
    });
    return { liked: false, removed: removed.count > 0, likeCount: video.likeCount };
  });
}

/**
 * 投币：amount 默认 1，单次最多 2；每个用户对同一视频累计上限 2 枚。
 *
 * 并发与重复点击的防法（不依赖先读后写）：
 * 1. 用 `INSERT ... ON CONFLICT DO UPDATE ... WHERE amount + n <= 2` 一次性把 Coin 行推进到新额度，
 *    只有成功推进的那条语句拿到 RETURNING；行锁天然把同一 (user, video) 的并发请求串行化。
 * 2. 再用 `UPDATE ... WHERE coin_balance >= n` 原子扣减余额，余额不足时返回 0 行。
 * 3. 任一步返回 0 行就抛错，事务回滚——包括第 1 步已经加上的 Coin 额度，避免白扣。
 * 4. 最后才给 Video.coinCount 加同样的增量，三处数字永远一致。
 */
export async function addCoins(opts: { userId: string; videoId: string; amount?: number }) {
  const amount = opts.amount ?? 1;
  if (!Number.isInteger(amount) || amount < 1 || amount > COIN_PER_VIDEO_LIMIT) {
    throw new RangeError(`amount must be an integer between 1 and ${COIN_PER_VIDEO_LIMIT}`);
  }

  return prisma.$transaction(async (tx) => {
    // 先占额度：已有行加 amount，没有行插入 amount；超过上限时 WHERE 不成立，返回 0 行
    const coinRows = await tx.$queryRaw<Array<{ amount: number }>>(Prisma.sql`
      INSERT INTO "Coin" ("id", "userId", "videoId", "amount", "createdAt")
      VALUES (${randomUUID()}, ${opts.userId}, ${opts.videoId}, ${amount}, now())
      ON CONFLICT ("userId", "videoId")
      DO UPDATE SET "amount" = "Coin"."amount" + ${amount}
      WHERE "Coin"."amount" + ${amount} <= ${COIN_PER_VIDEO_LIMIT}
      RETURNING "amount"
    `);
    if (coinRows.length === 0) throw new CoinLimitError();

    // 再扣余额：条件放在 WHERE 里，避免并发下两个请求都读到「够用」
    const balanceRows = await tx.$queryRaw<Array<{ coin_balance: number }>>(Prisma.sql`
      UPDATE "User"
      SET "coin_balance" = "coin_balance" - ${amount}
      WHERE "id" = ${opts.userId} AND "coin_balance" >= ${amount}
      RETURNING "coin_balance"
    `);
    if (balanceRows.length === 0) throw new InsufficientCoinsError();

    const video = await tx.video.update({
      where: { id: opts.videoId },
      data: { coinCount: { increment: amount } },
      select: { coinCount: true },
    });

    return {
      added: amount,
      amount: coinRows[0].amount,
      coinBalance: balanceRows[0].coin_balance,
      coinCount: video.coinCount,
    };
  });
}

/** 详情页初始化用：当前用户的点赞/投币状态、余额与视频计数 */
export async function getEngagementState(userId: string, videoId: string) {
  const [like, coin, video, user] = await Promise.all([
    prisma.videoLike.findUnique({
      where: { userId_videoId: { userId, videoId } },
      select: { userId: true },
    }),
    prisma.coin.findUnique({
      where: { userId_videoId: { userId, videoId } },
      select: { amount: true },
    }),
    prisma.video.findUnique({
      where: { id: videoId },
      select: { likeCount: true, coinCount: true },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { coinBalance: true },
    }),
  ]);

  return {
    liked: Boolean(like),
    coinAmount: coin?.amount ?? 0,
    likeCount: video?.likeCount ?? 0,
    coinCount: video?.coinCount ?? 0,
    coinBalance: user?.coinBalance ?? 0,
  };
}
