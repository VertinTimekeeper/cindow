import { Prisma } from "@prisma/client";
import { prisma } from "./db";

/**
 * 跨设备播放进度：读侧 + 冲突规则。
 *
 * 冲突规则（台账 docs/decisions.md 第 51 行已裁决）：以进度「产生时间」较新的一方为准，
 * 后写的旧进度不覆盖新进度；不采用「取更靠后的位置」。
 * 取舍：
 * - 取最大值会让进度只能前进，用户回拖重看时历史进度永远回不去；台账明确否决了这个做法。
 * - 按时间比较必须知道「这个进度是什么时候产生的」，所以 PUT 允许携带 clientUpdatedAt
 *   （播放器本地时间）。服务端只接受严格更新的时间戳；旧设备离线后补写会被忽略。
 * - 设备时钟可能不准：服务端把未来时间夹到当前时刻，避免一台设备把进度永久锁死；
 *   客户端不传 clientUpdatedAt 时按「到达时间」处理，语义退化为后写覆盖（与旧行为一致）。
 * - 同一毫秒的两次写入只保留先到的一次（WHERE 用严格小于），差异在 1ms 内，可忽略。
 */

export type WatchProgress = { progressSec: number; updatedAt: Date };

export async function readWatchProgress(userId: string, videoId: string): Promise<WatchProgress | null> {
  return prisma.watchHistory.findUnique({
    where: { userId_videoId: { userId, videoId } },
    select: { progressSec: true, updatedAt: true },
  });
}

export async function writeWatchProgress(opts: {
  userId: string;
  videoId: string;
  progressSec: number;
  clientUpdatedAt?: Date | null;
}): Promise<{ applied: boolean; progressSec: number; updatedAt: Date }> {
  const now = new Date();
  const incomingAt =
    opts.clientUpdatedAt && opts.clientUpdatedAt.getTime() <= now.getTime() ? opts.clientUpdatedAt : now;

  // 一条语句完成「不存在则插入 / 存在且更旧才覆盖」，WHERE 在 DO UPDATE 上生效，
  // 并发写入由主键 (userId, videoId) 上的行锁串行化，不需要先读后写。
  const rows = await prisma.$queryRaw<WatchProgress[]>(Prisma.sql`
    INSERT INTO "WatchHistory" ("userId", "videoId", "progressSec", "updatedAt")
    VALUES (${opts.userId}, ${opts.videoId}, ${opts.progressSec}, ${incomingAt})
    ON CONFLICT ("userId", "videoId")
    DO UPDATE SET
      "progressSec" = EXCLUDED."progressSec",
      "updatedAt" = EXCLUDED."updatedAt"
    WHERE "WatchHistory"."updatedAt" < EXCLUDED."updatedAt"
    RETURNING "progressSec", "updatedAt"
  `);

  if (rows.length > 0) return { applied: true, ...rows[0] };

  // 被判定为旧进度：返回库里的现值，让调用方知道实际生效的续播点
  const current = await readWatchProgress(opts.userId, opts.videoId);
  return {
    applied: false,
    progressSec: current?.progressSec ?? 0,
    updatedAt: current?.updatedAt ?? incomingAt,
  };
}
