import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { seedUser, seedVideo, startTempDatabase, type TempDb } from "./helpers/temp-db";

/**
 * 转码队列状态机：pending → processing → done / failed 的幂等与回收语义。
 *
 * 防的回归：
 * - enqueue 不是幂等：同一视频重复提交产生多行，或把 attempts/进度带进新任务；
 * - 领取不是原子互斥：两个 worker 同时领到同一条任务，但队列注释承诺靠 status 条件互斥；
 * - 卡死回收方向写反：心跳过期的任务被直接判 failed（应保留重试额度）；
 * - 120 分钟总闸只改任务不改视频：视频永远停在 processing，作者无法重新投稿。
 *
 * 不真跑 ffmpeg：只验证队列行的状态迁移。
 */

const started = await startTempDatabase("cindow_transcode");
if (!started.ok) console.warn(`[transcode] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;
const queue = db ? await import("@/server/media/transcodeQueue") : null;

afterAll(async () => {
  await db?.drop();
});

beforeEach(async () => {
  // 队列用例之间互相隔离：上一条留下的 pending 任务会被 claimNextJob 抢先领走
  await prisma?.transcodeJob.deleteMany({});
});

async function newVideo() {
  const author = await seedUser(prisma!);
  return seedVideo(prisma!, author.id);
}

describe.skipIf(!db)("转码队列状态机", () => {
  it("同一视频重复入队只有一行，且把上一次的尝试次数与进度重置", async () => {
    const video = await newVideo();
    await queue!.enqueueTranscode(video.id);
    await prisma!.transcodeJob.update({
      where: { videoId: video.id },
      data: { status: "processing", attempts: 2, progress: 60, lastError: "上次失败" },
    });

    await queue!.enqueueTranscode(video.id);

    const jobs = await prisma!.transcodeJob.findMany({ where: { videoId: video.id } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      status: "pending",
      attempts: 0,
      progress: 0,
      lastError: null,
    });
  });

  it("领取后同一任务不能被第二次领取", async () => {
    const video = await newVideo();
    await queue!.enqueueTranscode(video.id);

    const first = await queue!.claimNextJob();
    expect(first).toMatchObject({ videoId: video.id, attempts: 1 });

    const second = await queue!.claimNextJob();
    expect(second).toBeNull();

    const job = await prisma!.transcodeJob.findUniqueOrThrow({ where: { videoId: video.id } });
    expect(job.status).toBe("processing");
    expect(job.attempts).toBe(1);
    expect(job.heartbeatAt).not.toBeNull();
  });

  it("心跳过期但未达上限：退回 pending 并累加一次尝试", async () => {
    const video = await newVideo();
    await queue!.enqueueTranscode(video.id);
    await prisma!.transcodeJob.update({
      where: { videoId: video.id },
      data: {
        status: "processing",
        attempts: 0,
        heartbeatAt: new Date(Date.now() - 11 * 60 * 1000),
      },
    });

    const result = await queue!.reclaimStuckJobs();
    expect(result).toEqual({ expired: 0, requeued: 1, failed: 0 });

    const job = await prisma!.transcodeJob.findUniqueOrThrow({ where: { videoId: video.id } });
    expect(job.status).toBe("pending");
    expect(job.attempts).toBe(1);
    // 卡死回收不额外退避：下图立刻可再次被领取，attempts 再 +1
    expect(job.nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(await queue!.claimNextJob()).toMatchObject({ videoId: video.id, attempts: 2 });
  });

  it("心跳过期且已达上限：任务判 failed", async () => {
    const video = await newVideo();
    await prisma!.video.update({ where: { id: video.id }, data: { status: "processing" } });
    await queue!.enqueueTranscode(video.id);
    await prisma!.transcodeJob.update({
      where: { videoId: video.id },
      data: {
        status: "processing",
        attempts: 2,
        heartbeatAt: new Date(Date.now() - 11 * 60 * 1000),
      },
    });

    const result = await queue!.reclaimStuckJobs();
    expect(result).toEqual({ expired: 0, requeued: 0, failed: 1 });

    const job = await prisma!.transcodeJob.findUniqueOrThrow({ where: { videoId: video.id } });
    expect(job.status).toBe("failed");
    expect(job.attempts).toBe(3);
    expect(job.finishedAt).not.toBeNull();

    // 重试额度用尽同样是转码失败：稿件必须收尾为 failed，不能永远停在「转码中」
    const updated = await prisma!.video.findUniqueOrThrow({ where: { id: video.id } });
    expect(updated.status).toBe("failed");
  });

  it("超过 120 分钟总闸：任务与视频都被收尾，不再重试", async () => {
    const video = await newVideo();
    await prisma!.video.update({ where: { id: video.id }, data: { status: "processing" } });
    await queue!.enqueueTranscode(video.id);
    await prisma!.transcodeJob.update({
      where: { videoId: video.id },
      data: {
        status: "processing",
        attempts: 1,
        createdAt: new Date(Date.now() - 121 * 60 * 1000),
      },
    });

    const result = await queue!.reclaimStuckJobs();
    expect(result).toEqual({ expired: 1, requeued: 0, failed: 0 });

    const job = await prisma!.transcodeJob.findUniqueOrThrow({ where: { videoId: video.id } });
    expect(job.status).toBe("failed");
    expect(job.finishedAt).not.toBeNull();

    const updated = await prisma!.video.findUniqueOrThrow({ where: { id: video.id } });
    expect(updated.status).toBe("failed");
  });
});
