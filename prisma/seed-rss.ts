/**
 * RSS 分区种子：接入 5 个真实 B 站 UP 主的 RSSHub 源，并把站内自己的投稿登记成一个源。
 *
 * 运行：npm run rss:seed
 * - 只写订阅源与条目元数据，不下载视频、不镜像正文
 * - 所有标题/封面/作者/发布时间均来自源站真实字段；抓不到就保留 lastError，绝不补假条目
 * - 时长来源：RSSHub 的 bilibili 路由不带时长，这里用 B 站官方 web-interface/view 补齐，
 *   接口不可达时留 0 并在输出里注明，不猜
 */
import { PrismaClient } from "@prisma/client";
import { fetchSource, syncInternalSource } from "../src/server/rss/fetcher";

const prisma = new PrismaClient();

// rsshub.app 在当前网络不可达，默认用可用镜像；换实例时改环境变量即可
const RSSHUB_BASE = (process.env.RSSHUB_BASE_URL ?? "https://rsshub.liumingye.cn").replace(/\/+$/, "");

const BILIBILI_SOURCES: Array<{ uid: string; note: string }> = [
  { uid: "546195", note: "老番茄" },
  { uid: "946974", note: "影视飓风" },
  { uid: "163637592", note: "老师好我叫何同学" },
  { uid: "517327498", note: "罗翔说刑法" },
  { uid: "927587", note: "木鱼水心" },
];

const INTERNAL_URL = "internal://cindow";

async function ensureSources() {
  await prisma.feedSource.upsert({
    where: { url: INTERNAL_URL },
    create: {
      url: INTERNAL_URL,
      title: "Cindow 站内投稿",
      siteUrl: "/",
      kind: "internal",
      section: "rss",
      fetchInterval: 10,
    },
    // 站内源不需要网络，标题固定，重复执行不覆盖人工修改
    update: { enabled: true },
  });

  for (const source of BILIBILI_SOURCES) {
    const url = `${RSSHUB_BASE}/bilibili/user/video/${source.uid}`;
    await prisma.feedSource.upsert({
      where: { url },
      create: {
        url,
        // 留空让抓取结果回填真实频道标题；抓取失败时页面会显示抓取错误
        title: "",
        siteUrl: `https://space.bilibili.com/${source.uid}`,
        kind: "rss",
        section: "rss",
        fetchInterval: 30,
      },
      update: { enabled: true },
    });
    console.log(`[seed] 订阅源已登记：${source.note}（UID ${source.uid}）`);
  }
}

const BVID_PATTERN = /BV[0-9A-Za-z]{10}/;

type BilibiliView = { code: number; data?: { duration?: number } };

/** 用 B 站官方接口补时长；失败返回 null，由调用方保留 0 */
async function fetchDuration(bvid: string): Promise<number | null> {
  try {
    const response = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; CindowSeed/1.0)", referer: "https://www.bilibili.com/" },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as BilibiliView;
    if (payload.code !== 0 || !payload.data?.duration) return null;
    return Math.round(payload.data.duration);
  } catch {
    return null;
  }
}

async function enrichDurations() {
  const rows = await prisma.feedItem.findMany({
    where: { durationSec: 0, source: { kind: "rss" } },
    select: { id: true, link: true },
    take: 400,
  });

  let filled = 0;
  let failed = 0;
  let apiBlocked = false;

  for (const row of rows) {
    const bvid = BVID_PATTERN.exec(row.link)?.[0];
    if (!bvid) continue;
    if (apiBlocked) {
      failed += 1;
      continue;
    }

    const duration = await fetchDuration(bvid);
    if (duration === null) {
      failed += 1;
      // 首个失败后不再继续打接口，避免种子脚本在无网环境里拖很久
      if (failed >= 3) apiBlocked = true;
    } else {
      await prisma.feedItem.update({ where: { id: row.id }, data: { durationSec: duration } });
      filled += 1;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return { total: rows.length, filled, failed, apiBlocked };
}

async function main() {
  console.log(`[seed] RSSHub 实例：${RSSHUB_BASE}`);

  await ensureSources();

  const internal = await prisma.feedSource.findUniqueOrThrow({ where: { url: INTERNAL_URL } });
  const internalOutcome = await syncInternalSource(internal.id);
  console.log(`[seed] 站内源：${internalOutcome.received} 条（新增 ${internalOutcome.added}）`);

  const sources = await prisma.feedSource.findMany({
    where: { kind: "rss" },
    orderBy: { createdAt: "asc" },
    select: { id: true, url: true },
  });

  for (const source of sources) {
    const outcome = await fetchSource(source.id);
    const label = outcome.status === "failed" ? `失败：${outcome.error}` : `${outcome.status}，新增 ${outcome.added}`;
    console.log(`[seed] ${source.url}\n        → ${label}`);
  }

  // 抓取失败时频道标题回填不了，给一个可读的兜底，避免页面出现空白标题
  const untitled = await prisma.feedSource.findMany({ where: { title: "" }, select: { id: true, url: true } });
  for (const source of untitled) {
    const uid = /\/user\/video\/([^/]+)$/.exec(source.url)?.[1] ?? "unknown";
    await prisma.feedSource.update({ where: { id: source.id }, data: { title: `B站源 UID ${uid}` } });
  }

  const enrichment = await enrichDurations();
  if (enrichment.apiBlocked) {
    console.log(
      `[seed] 时长补齐中断：B 站接口不可达（已补 ${enrichment.filled}/${enrichment.total}，其余保持 0）`,
    );
  } else {
    console.log(`[seed] 时长补齐：${enrichment.filled}/${enrichment.total} 条（失败 ${enrichment.failed}）`);
  }

  const [sourceCount, itemCount] = await Promise.all([
    prisma.feedSource.count(),
    prisma.feedItem.count(),
  ]);
  console.log(`[seed] 完成：${sourceCount} 个订阅源，${itemCount} 条条目`);
}

main()
  .catch((error) => {
    console.error("[seed] 失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
