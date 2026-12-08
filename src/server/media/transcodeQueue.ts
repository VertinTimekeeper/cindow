import { readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { TranscodeJob } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ensureDir, hasFfmpeg, MEDIA_ROOT, probeDurationMs } from "@/lib/media";
import { notifyVideoCompleted } from "@/lib/events/notify";
import { buildDerivatives } from "./derive";

/**
 * 异步转码队列。
 *
 * 状态机：pending → processing → done / failed，一条视频只有一行任务，重试复用同一行。
 * - worker 每 60 秒写一次心跳；processing 且心跳超过 10 分钟未更新视为卡死，退回 pending；
 * - 同一任务最多尝试 3 次，失败退避 1/2/4 分钟；
 * - 未完成任务创建超过 120 分钟一律终止并置 failed，避免永远占着「转码中」；
 * - 没有可用清晰度时不发布，转码失败写 Video.status=failed（rejected 只表示审核未通过）。
 */

const HEARTBEAT_MS = 60 * 1000;
const STALE_HEARTBEAT_MS = 10 * 60 * 1000;
const MAX_TOTAL_MS = 120 * 60 * 1000;
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [60 * 1000, 120 * 1000, 240 * 1000];

const TMP_ROOT = path.join(MEDIA_ROOT, ".transcode-tmp");

export type ReclaimResult = { expired: number; requeued: number; failed: number };

/** 入队（幂等）：同一视频重复提交只保留一行，并把上一次的尝试次数与进度清零 */
export async function enqueueTranscode(videoId: string): Promise<TranscodeJob> {
  return prisma.transcodeJob.upsert({
    where: { videoId },
    create: { videoId, status: "pending" },
    update: {
      status: "pending",
      progress: 0,
      attempts: 0,
      lastError: null,
      heartbeatAt: null,
      nextAttemptAt: new Date(),
      startedAt: null,
      finishedAt: null,
    },
  });
}

/**
 * 领取一条到期任务。先查后改，并用 `status='pending'` 作为乐观锁条件，
 * 两个 worker 同时领取时只有一个 updateMany 能命中。
 */
export async function claimNextJob(): Promise<TranscodeJob | null> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = await prisma.transcodeJob.findFirst({
      where: { status: "pending", nextAttemptAt: { lte: new Date() } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, startedAt: true },
    });
    if (!candidate) return null;

    const now = new Date();
    const claimed = await prisma.transcodeJob.updateMany({
      where: { id: candidate.id, status: "pending" },
      data: {
        status: "processing",
        attempts: { increment: 1 },
        heartbeatAt: now,
        startedAt: candidate.startedAt ?? now,
        progress: 5,
      },
    });
    if (claimed.count === 1) {
      return prisma.transcodeJob.findUnique({ where: { id: candidate.id } });
    }
  }
  return null;
}

/**
 * 回收卡死与超时任务。顺序很重要：先处理 120 分钟总闸，再处理心跳过期，
 * 否则同一条任务会被两个分支重复计数。
 */
export async function reclaimStuckJobs(): Promise<ReclaimResult> {
  const now = new Date();
  const expiredCutoff = new Date(now.getTime() - MAX_TOTAL_MS);
  const staleCutoff = new Date(now.getTime() - STALE_HEARTBEAT_MS);
  const result: ReclaimResult = { expired: 0, requeued: 0, failed: 0 };

  const expiredJobs = await prisma.transcodeJob.findMany({
    where: { status: { in: ["pending", "processing"] }, createdAt: { lt: expiredCutoff } },
    select: { id: true, videoId: true },
  });
  for (const job of expiredJobs) {
    const updated = await prisma.transcodeJob.updateMany({
      where: { id: job.id, status: { in: ["pending", "processing"] } },
      data: {
        status: "failed",
        progress: 0,
        lastError: "转码超时（超过 120 分钟）",
        heartbeatAt: null,
        finishedAt: now,
      },
    });
    if (updated.count !== 1) continue;
    result.expired += 1;
    await prisma.video
      .updateMany({
        where: { id: job.videoId, status: { notIn: ["published", "rejected"] } },
        data: { status: "failed" },
      })
      .catch(() => {});
  }

  const stuckJobs = await prisma.transcodeJob.findMany({
    where: {
      status: "processing",
      OR: [{ heartbeatAt: null }, { heartbeatAt: { lt: staleCutoff } }],
    },
    select: { id: true, videoId: true, attempts: true },
  });
  for (const job of stuckJobs) {
    const attempts = job.attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      const updated = await prisma.transcodeJob.updateMany({
        where: { id: job.id, status: "processing" },
        data: {
          status: "failed",
          attempts,
          progress: 0,
          lastError: "转码心跳超时，重试次数已用尽",
          heartbeatAt: null,
          finishedAt: now,
        },
      });
      if (updated.count !== 1) continue;
      result.failed += 1;
      await prisma.video
        .updateMany({
          where: { id: job.videoId, status: { notIn: ["published", "rejected"] } },
          data: { status: "failed" },
        })
        .catch(() => {});
      continue;
    }

    const updated = await prisma.transcodeJob.updateMany({
      where: { id: job.id, status: "processing" },
      data: {
        status: "pending",
        attempts,
        progress: 0,
        lastError: "转码心跳超时，已重新排队",
        heartbeatAt: null,
        nextAttemptAt: now,
      },
    });
    if (updated.count === 1) result.requeued += 1;
  }

  return result;
}

/** 清理不属于任何活动任务的临时目录，返回清理数量 */
export async function cleanupOrphanTmp(): Promise<number> {
  let entries;
  try {
    entries = await readdir(TMP_ROOT, { withFileTypes: true });
  } catch {
    return 0;
  }

  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const job = await prisma.transcodeJob
      .findUnique({ where: { id: entry.name }, select: { status: true } })
      .catch(() => null);
    if (job?.status === "processing") continue;
    await rm(path.join(TMP_ROOT, entry.name), { recursive: true, force: true }).then(
      () => {
        removed += 1;
      },
      () => {},
    );
  }
  return removed;
}

async function findOriginal(dir: string): Promise<string | null> {
  let entries;
  try {
    entries = await readdir(dir);
  } catch {
    return null;
  }
  const name = entries.find((entry) => entry.startsWith("original."));
  return name ? path.join(dir, name) : null;
}

async function moveInto(from: string, to: string): Promise<void> {
  await rm(to, { force: true }).catch(() => {});
  await rename(from, to);
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

async function failJob(
  job: TranscodeJob,
  reason: string,
  options: { permanent: boolean; tmpDir: string },
): Promise<void> {
  const terminal = options.permanent || job.attempts >= MAX_ATTEMPTS;

  if (terminal) {
    const updated = await prisma.transcodeJob.updateMany({
      where: { id: job.id, status: "processing" },
      data: {
        status: "failed",
        lastError: reason,
        progress: 0,
        heartbeatAt: null,
        finishedAt: new Date(),
      },
    });
    if (updated.count === 1) {
      await prisma.video
        .updateMany({
          where: { id: job.videoId, status: { notIn: ["published", "rejected"] } },
          data: { status: "failed" },
        })
        .catch(() => {});
    }
  } else {
    const backoff = BACKOFF_MS[Math.min(job.attempts - 1, BACKOFF_MS.length - 1)] ?? 60 * 1000;
    await prisma.transcodeJob
      .updateMany({
        where: { id: job.id, status: "processing" },
        data: {
          status: "pending",
          progress: 0,
          lastError: reason,
          heartbeatAt: null,
          nextAttemptAt: new Date(Date.now() + backoff),
        },
      })
      .catch(() => {});
  }

  await rm(options.tmpDir, { recursive: true, force: true }).catch(() => {});
}

/**
 * 没有 ffmpeg 时的降级路径：保留原片直接发布，至少能播放。
 * 生产镜像自带 ffmpeg，正常不会走到这里。
 */
async function publishOriginalOnly(job: TranscodeJob, originalPath: string): Promise<void> {
  const fileName = path.basename(originalPath);
  const info = await stat(originalPath);
  const durationSec = Math.round((await probeDurationMs(originalPath)) / 1000);
  const now = new Date();

  await prisma.$transaction([
    prisma.videoSource.deleteMany({
      where: { videoId: job.videoId, label: { not: "original" } },
    }),
    prisma.videoSource.upsert({
      where: { videoId_label: { videoId: job.videoId, label: "original" } },
      create: {
        videoId: job.videoId,
        label: "original",
        width: 0,
        height: 0,
        bitrate: 0,
        filesize: info.size,
        url: `/media/${job.videoId}/${fileName}`,
      },
      update: {
        width: 0,
        height: 0,
        bitrate: 0,
        filesize: info.size,
        url: `/media/${job.videoId}/${fileName}`,
      },
    }),
    prisma.video.updateMany({
      where: { id: job.videoId, status: { notIn: ["published", "rejected"] } },
      data: {
        status: "published",
        durationSec,
        publishedAt: now,
        mediaVersion: { increment: 1 },
      },
    }),
    prisma.transcodeJob.update({
      where: { id: job.id },
      data: { status: "done", progress: 100, lastError: null, heartbeatAt: null, finishedAt: now },
    }),
  ]);

  await notifyVideoCompleted(job.videoId).catch(() => {});
}

/** 执行一条已领取的任务；内部自行处理成功落库、失败退避与临时目录清理 */
export async function runJob(job: TranscodeJob): Promise<void> {
  const dir = path.join(MEDIA_ROOT, job.videoId);
  const tmpDir = path.join(TMP_ROOT, job.id);
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const report = async (progress: number) => {
    await prisma.transcodeJob
      .updateMany({
        where: { id: job.id, status: "processing" },
        data: { progress, heartbeatAt: new Date() },
      })
      .catch(() => {});
  };

  try {
    await ensureDir(tmpDir);
    await report(10);

    const video = await prisma.video.findFirst({
      where: { id: job.videoId },
      select: { id: true, status: true, publishedAt: true },
    });
    if (!video) {
      await failJob(job, "视频记录不存在，无法转码", { permanent: true, tmpDir });
      return;
    }

    const originalPath = await findOriginal(dir);
    if (!originalPath) {
      // 原片不存在是文件层面的永久失败，重试不会变好
      await failJob(job, "找不到原片文件，无法转码", { permanent: true, tmpDir });
      return;
    }

    heartbeat = setInterval(() => {
      void prisma.transcodeJob
        .updateMany({
          where: { id: job.id, status: "processing" },
          data: { heartbeatAt: new Date() },
        })
        .catch(() => {});
    }, HEARTBEAT_MS);

    if (!(await hasFfmpeg())) {
      await publishOriginalOnly(job, originalPath);
      return;
    }

    const built = await buildDerivatives(originalPath, tmpDir, report);
    if (!built.ok) {
      await failJob(job, built.reason, { permanent: built.permanent, tmpDir });
      return;
    }

    // 全部产物生成成功后，才原子 rename 进正式媒体目录
    await ensureDir(dir);
    for (const derivative of built.derivatives) {
      await moveInto(derivative.file, path.join(dir, derivative.fileName));
    }
    await moveInto(built.posterPath, path.join(dir, "poster.webp"));
    await moveInto(built.thumbPath, path.join(dir, "thumb.webp"));

    const now = new Date();
    const labels = built.derivatives.map((item) => item.label);

    await prisma.$transaction([
      prisma.videoSource.deleteMany({
        where: { videoId: job.videoId, label: { notIn: labels } },
      }),
      ...built.derivatives.map((item) =>
        prisma.videoSource.upsert({
          where: { videoId_label: { videoId: job.videoId, label: item.label } },
          create: {
            videoId: job.videoId,
            label: item.label,
            width: item.width,
            height: item.height,
            bitrate: item.bitrate,
            filesize: item.filesize,
            url: `/media/${job.videoId}/${item.fileName}`,
          },
          update: {
            width: item.width,
            height: item.height,
            bitrate: item.bitrate,
            filesize: item.filesize,
            url: `/media/${job.videoId}/${item.fileName}`,
          },
        }),
      ),
      prisma.video.updateMany({
        where: { id: job.videoId, status: { notIn: ["published", "rejected"] } },
        data: {
          status: "published",
          durationSec: Math.round(built.durationSec),
          coverUrl: `/media/${job.videoId}/poster.webp`,
          publishedAt: video.publishedAt ?? now,
          mediaVersion: { increment: 1 },
        },
      }),
      prisma.transcodeJob.update({
        where: { id: job.id },
        data: {
          status: "done",
          progress: 100,
          lastError: null,
          heartbeatAt: null,
          finishedAt: now,
        },
      }),
    ]);

    await notifyVideoCompleted(job.videoId).catch(() => {});
  } catch (error) {
    await failJob(job, `转码异常：${errorText(error)}`, { permanent: false, tmpDir });
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
