/**
 * 抓取到期的订阅源。
 *
 * 用法：
 *   npm run rss:fetch          只抓到期的源（nextFetchAt 为空或已过，失败退避会把它推后）
 *   npm run rss:fetch -- --all 无视 nextFetchAt，强制抓所有启用的源
 *
 * 适合挂 cron / worker 定时跑；抓取本身只存元数据，不下载视频与正文。
 */
import { prisma } from "../src/lib/db";
import { fetchDueSources, fetchSource } from "../src/server/rss/fetcher";

async function main() {
  const all = process.argv.includes("--all");

  const outcomes = all
    ? await (async () => {
        const sources = await prisma.feedSource.findMany({
          where: { enabled: true },
          orderBy: { createdAt: "asc" },
          select: { id: true },
        });
        const results = [];
        for (const source of sources) results.push(await fetchSource(source.id));
        return results;
      })()
    : await fetchDueSources();

  if (outcomes.length === 0) {
    console.log("[rss] 没有到期的订阅源");
    return;
  }

  for (const outcome of outcomes) {
    const detail =
      outcome.status === "failed"
        ? `失败：${outcome.error}`
        : `${outcome.status}，解析 ${outcome.received} 条，新增 ${outcome.added} 条`;
    console.log(`[rss] ${outcome.title || outcome.sourceId} → ${detail}`);
  }

  const failed = outcomes.filter((outcome) => outcome.status === "failed").length;
  console.log(`[rss] 完成 ${outcomes.length} 个源，失败 ${failed} 个`);
}

main()
  .catch((error) => {
    console.error("[rss] 抓取出错：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
