import { prisma } from "../src/lib/db";
import { MEDIA_ROOT } from "../src/lib/media";
import { purgeDeleted } from "../src/lib/purge";

/**
 * 软删数据物理清理。默认 dry-run，只有显式 --apply 才真的删文件、删行。
 *
 * 用法：
 *   npm run media:purge               # 打印到期视频清单与总体积，不改任何东西
 *   npm run media:purge -- --apply    # 真正执行（供 cron / systemd timer 调用）
 *
 * 处理顺序：视频媒体目录 → 视频行（级联子表）→ 过期且无子回复的评论占位。
 * 删除是否生效以 DELETE ... RETURNING 的返回值为准，重复执行不会重复计数。
 */

const APPLY = process.argv.includes("--apply");

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = "B";
  for (const next of units) {
    if (value < 1024) break;
    value /= 1024;
    unit = next;
  }
  return `${value.toFixed(2)} ${unit}`;
}

async function main() {
  const mode = APPLY ? "APPLY" : "DRY-RUN";
  const result = await purgeDeleted({
    db: prisma,
    mediaRoot: MEDIA_ROOT,
    apply: APPLY,
    logger: {
      info: (line) => console.log(line),
      warn: (line) => console.warn(line),
    },
  });

  const { videos, comments } = result;
  console.log(
    `\n[purge] ${mode}：视频保留期 ${videos.retentionDays} 天，` +
      `截止 ${videos.cutoff.toISOString()}`,
  );

  if (videos.items.length === 0) {
    console.log("[purge] 没有到期的软删视频");
  } else {
    console.log("[purge] 到期视频：");
    for (const item of videos.items) {
      const state = item.deleted ? "已删除" : APPLY ? "跳过" : "待删除";
      const media = item.mediaKeys.length > 0 ? item.mediaKeys.join(", ") : "(无媒体目录)";
      console.log(
        `  - ${item.id}「${item.title}」` +
          `\n      删除于 ${item.deletedAt.toISOString()}；媒体目录 ${media}；` +
          `${formatBytes(item.bytes)} / ${item.files} 个文件；${state}`,
      );
    }
  }

  console.log(
    `[purge] 视频合计：扫描 ${videos.scanned}，删除 ${videos.deleted}，跳过 ${videos.skipped}；` +
      `${APPLY ? "已释放" : "待释放"} ${formatBytes(
        APPLY ? videos.bytesFreed : videos.plannedBytes,
      )} / ${APPLY ? videos.filesDeleted : videos.plannedFiles} 个文件`,
  );
  console.log(
    `[purge] 评论占位：保留期 ${comments.retentionDays} 天，` +
      `${APPLY ? "删除" : "待删除"} ${APPLY ? comments.deleted : comments.scanned} 条`,
  );

  const failures = [...videos.failures, ...comments.failures];
  if (failures.length > 0) {
    console.error(`[purge] 有 ${failures.length} 项失败，保留数据库行待下次重试：`);
    for (const failure of failures) {
      const target = "videoId" in failure ? `视频 ${failure.videoId}` : `评论 ${failure.commentId}`;
      console.error(`  - ${target}：${failure.reason}`);
    }
    process.exitCode = 1;
  }
}

void main()
  .catch((error) => {
    console.error("[purge] 执行失败", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
  });
