/**
 * 转码队列 worker。
 *
 * 用法：
 *   npm run worker:transcode          常驻消费，空闲时 3 秒轮询一次
 *   npm run worker:transcode -- --once 只处理一个到期任务后退出（本地验证用）
 *
 * 每轮先做回收（120 分钟闸 + 心跳卡死 + 残留临时目录），再领取任务。
 */
import { prisma } from "../src/lib/db";
import {
  claimNextJob,
  cleanupOrphanTmp,
  reclaimStuckJobs,
  runJob,
} from "../src/server/media/transcodeQueue";

const IDLE_MS = 3000;
const RECLAIM_EVERY_MS = 60_000;

async function main() {
  const once = process.argv.includes("--once");
  let lastReclaim = 0;
  let running = true;

  const stop = () => {
    running = false;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  while (running) {
    if (Date.now() - lastReclaim >= RECLAIM_EVERY_MS) {
      const reclaimed = await reclaimStuckJobs().catch((error) => {
        console.error("[worker] 回收失败", error);
        return { expired: 0, requeued: 0, failed: 0 };
      });
      const tmpRemoved = await cleanupOrphanTmp().catch(() => 0);
      if (reclaimed.expired || reclaimed.requeued || reclaimed.failed || tmpRemoved) {
        console.log(
          `[worker] 回收：超时终止 ${reclaimed.expired}，卡死重排 ${reclaimed.requeued}，` +
            `卡死判失败 ${reclaimed.failed}，清理残留临时目录 ${tmpRemoved}`,
        );
      }
      lastReclaim = Date.now();
    }

    const job = await claimNextJob();
    if (!job) {
      if (once) break;
      await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
      continue;
    }

    console.log(`[worker] 领取任务 ${job.id}（视频 ${job.videoId}，第 ${job.attempts} 次）`);
    await runJob(job);
    console.log(`[worker] 任务 ${job.id} 结束`);
    if (once) break;
  }

  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error("[worker] 异常退出", error);
  await prisma.$disconnect().catch(() => {});
  process.exitCode = 1;
});
