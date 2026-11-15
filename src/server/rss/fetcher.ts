import { prisma } from "@/lib/db";
import { parseFeed, type ParsedItem } from "@/lib/rss/parse";

/**
 * 服务端订阅抓取。
 *
 * 约束（与本分区需求一致）：
 * - 只抓 XML 元数据，不下载视频文件、不镜像正文；封面只存 URL。
 * - 带超时；有 ETag / Last-Modified 时发条件请求，304 只更新时间戳。
 * - 失败按 failureCount 指数退避，原因写进 lastError，不静默吞掉。
 */

const FETCH_TIMEOUT_MS = 15_000;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;
const USER_AGENT = "CindowFeedBot/1.0 (+local demo; metadata only)";

export type FetchStatus = "updated" | "not-modified" | "failed" | "skipped";

export type FetchOutcome = {
  sourceId: string;
  title: string;
  status: FetchStatus;
  /** 源里解析出的条目数（包含已存在的） */
  received: number;
  /** 本次新增入库的条目数 */
  added: number;
  error?: string;
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    // AbortSignal.timeout 抛的是 TimeoutError；换成更可读的说法
    if (error.name === "TimeoutError") return `请求超时（>${FETCH_TIMEOUT_MS / 1000}s）`;
    return error.message;
  }
  return String(error);
}

/** 简单 SSRF 防护：只允许 http(s)，拒绝本机与内网字面量地址 */
export function assertFetchableUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("订阅地址不是合法 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`不支持的协议：${url.protocol}`);
  }
  const host = url.hostname.toLowerCase();
  const privateHost =
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (privateHost) throw new Error("订阅地址指向内网，已拒绝抓取");
  return url;
}

function backoffMs(failureCount: number, intervalMin: number): number {
  const base = Math.max(1, intervalMin) * 60_000;
  const grown = base * 2 ** Math.min(failureCount, 6);
  return Math.min(grown, MAX_BACKOFF_MS);
}

/**
 * 站内源：把已发布、公开、未被隐藏/软删的视频同步成 FeedItem。
 * 只存路径与元数据，不复制文件；封面路径在展示时再签名。
 */
export async function syncInternalSource(sourceId: string): Promise<FetchOutcome> {
  const source = await prisma.feedSource.findUnique({ where: { id: sourceId } });
  if (!source) throw new Error("订阅源不存在");

  const videos = await prisma.video.findMany({
    where: { status: "published", visibility: "public", isHidden: false, isDeleted: false },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 60,
    select: {
      id: true,
      title: true,
      description: true,
      coverUrl: true,
      durationSec: true,
      publishedAt: true,
      createdAt: true,
      author: { select: { displayName: true } },
    },
  });

  const rows = videos.map((video) => ({
    sourceId,
    guid: `cindow:video:${video.id}`,
    title: video.title,
    author: video.author.displayName,
    summary: video.description ? video.description.slice(0, 600) : null,
    // 站内封面存原始路径，展示层再走 /media 签名，避免把会过期的签名写进库
    coverUrl: video.coverUrl ? video.coverUrl.replace(/\/poster\.webp$/, "/thumb.webp") : null,
    link: `/watch/${video.id}`,
    durationSec: video.durationSec,
    publishedAt: video.publishedAt ?? video.createdAt,
  }));

  const created = rows.length
    ? await prisma.feedItem.createMany({ data: rows, skipDuplicates: true })
    : { count: 0 };

  // 站内源是完整快照：视频被隐藏/软删后，对应条目要跟着消失
  const keep = rows.map((row) => row.guid);
  await prisma.feedItem.deleteMany({
    where: keep.length
      ? { sourceId, guid: { notIn: keep } }
      : { sourceId },
  });

  const interval = source.fetchInterval;
  await prisma.feedSource.update({
    where: { id: sourceId },
    data: {
      lastFetchedAt: new Date(),
      lastError: null,
      failureCount: 0,
      nextFetchAt: new Date(Date.now() + Math.max(1, interval) * 60_000),
    },
  });

  return {
    sourceId,
    title: source.title,
    status: "updated",
    received: rows.length,
    added: created.count,
  };
}

export async function fetchSource(sourceId: string): Promise<FetchOutcome> {
  const source = await prisma.feedSource.findUnique({ where: { id: sourceId } });
  if (!source) throw new Error("订阅源不存在");
  if (!source.enabled) {
    return { sourceId, title: source.title, status: "skipped", received: 0, added: 0 };
  }
  if (source.kind === "internal") return syncInternalSource(sourceId);

  let url: URL;
  try {
    url = assertFetchableUrl(source.url);
  } catch (error) {
    const message = errorMessage(error);
    await prisma.feedSource.update({
      where: { id: sourceId },
      data: {
        lastFetchedAt: new Date(),
        lastError: message,
        failureCount: { increment: 1 },
        nextFetchAt: new Date(Date.now() + backoffMs(source.failureCount + 1, source.fetchInterval)),
      },
    });
    return { sourceId, title: source.title, status: "failed", received: 0, added: 0, error: message };
  }

  const headers: Record<string, string> = {
    "user-agent": USER_AGENT,
    accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5",
  };
  if (source.etag) headers["if-none-match"] = source.etag;
  if (source.lastModified) headers["if-modified-since"] = source.lastModified;

  try {
    const response = await fetch(url, {
      headers,
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    // 304：内容没变，既不改条目也不碰 lastError 之外的字段
    if (response.status === 304) {
      await prisma.feedSource.update({
        where: { id: sourceId },
        data: {
          lastFetchedAt: new Date(),
          lastError: null,
          failureCount: 0,
          nextFetchAt: new Date(Date.now() + Math.max(1, source.fetchInterval) * 60_000),
        },
      });
      return { sourceId, title: source.title, status: "not-modified", received: 0, added: 0 };
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    }

    const xml = await response.text();
    if (!/<(rss|feed)\b/i.test(xml)) {
      throw new Error(`返回内容不是 RSS/Atom（HTTP ${response.status}，${xml.length} 字节）`);
    }

    const parsed = parseFeed(xml, url.toString());
    if (parsed.items.length === 0) {
      // 200 但解析不出条目，通常是接口结构变了；这必须记成失败，不能当成「没有更新」
      throw new Error("解析到 0 条条目，疑似接口结构变化");
    }

    const added = await storeItems(sourceId, parsed.items);
    const etag = response.headers.get("etag");
    const lastModified = response.headers.get("last-modified");

    await prisma.feedSource.update({
      where: { id: sourceId },
      data: {
        // 源标题以抓取结果为准，但保留人工改过的标题（只在为空时回填）
        title: source.title || parsed.title || source.url,
        siteUrl: source.siteUrl ?? parsed.siteUrl,
        lastFetchedAt: new Date(),
        lastError: null,
        failureCount: 0,
        nextFetchAt: new Date(Date.now() + Math.max(1, source.fetchInterval) * 60_000),
        etag: etag ?? source.etag,
        lastModified: lastModified ?? source.lastModified,
      },
    });

    return {
      sourceId,
      title: source.title,
      status: "updated",
      received: parsed.items.length,
      added,
    };
  } catch (error) {
    const message = errorMessage(error).slice(0, 500);
    const failures = source.failureCount + 1;
    await prisma.feedSource.update({
      where: { id: sourceId },
      data: {
        lastFetchedAt: new Date(),
        lastError: message,
        failureCount: failures,
        nextFetchAt: new Date(Date.now() + backoffMs(failures, source.fetchInterval)),
      },
    });
    return { sourceId, title: source.title, status: "failed", received: 0, added: 0, error: message };
  }
}

async function storeItems(sourceId: string, items: ParsedItem[]): Promise<number> {
  const created = await prisma.feedItem.createMany({
    data: items.map((item) => ({
      sourceId,
      guid: item.guid,
      title: item.title,
      author: item.author,
      summary: item.summary,
      coverUrl: item.coverUrl,
      link: item.link,
      publishedAt: item.publishedAt,
    })),
    skipDuplicates: true,
  });
  return created.count;
}

/** 抓取所有到期的启用源（nextFetchAt 为空或已过）。脚本与手动触发共用 */
export async function fetchDueSources(limit = 20): Promise<FetchOutcome[]> {
  const sources = await prisma.feedSource.findMany({
    where: {
      enabled: true,
      OR: [{ nextFetchAt: null }, { nextFetchAt: { lte: new Date() } }],
    },
    orderBy: [{ nextFetchAt: "asc" }, { createdAt: "asc" }],
    take: limit,
    select: { id: true },
  });

  const results: FetchOutcome[] = [];
  // 串行即可：源数量很少，串行能避免同时打同一个 RSSHub 实例
  for (const source of sources) {
    results.push(await fetchSource(source.id));
  }
  return results;
}
