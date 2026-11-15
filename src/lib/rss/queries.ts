import { prisma } from "@/lib/db";
import { signMediaUrl } from "@/lib/media-sign";

/**
 * RSS 分区只读查询。列表按发布时间倒序；发布时间缺失的条目排最后，
 * 再按 id 倒序保证同一时间戳下顺序稳定（与全站 (时间, id) 的排序口径一致）。
 */

export type RssSourceView = {
  id: string;
  url: string;
  title: string;
  siteUrl: string | null;
  kind: string;
  enabled: boolean;
  itemCount: number;
  lastFetchedAt: Date | null;
  lastError: string | null;
  failureCount: number;
};

export type RssItemView = {
  id: string;
  title: string;
  author: string | null;
  summary: string | null;
  coverUrl: string | null;
  link: string;
  durationSec: number;
  publishedAt: Date | null;
  source: { id: string; title: string; kind: string };
};

export async function getRssSources(): Promise<RssSourceView[]> {
  const rows = await prisma.feedSource.findMany({
    orderBy: [{ enabled: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      url: true,
      title: true,
      siteUrl: true,
      kind: true,
      enabled: true,
      lastFetchedAt: true,
      lastError: true,
      failureCount: true,
      _count: { select: { items: true } },
    },
  });

  return rows.map(({ _count, ...row }) => ({ ...row, itemCount: _count.items }));
}

/**
 * 封面地址解析：站内 /media 路径必须换成签名 URL 才能通过媒体路由校验；
 * 外站绝对 URL 原样返回（由 CSP 的 img-src 白名单放行）。
 */
async function resolveCover(coverUrl: string | null): Promise<string | null> {
  if (!coverUrl) return null;
  if (!coverUrl.startsWith("/media/")) return coverUrl;
  try {
    return await signMediaUrl(coverUrl);
  } catch {
    // 未配置签名密钥时不阻塞页面，退化成无封面
    return null;
  }
}

export async function getRssItems(limit = 120): Promise<RssItemView[]> {
  const rows = await prisma.feedItem.findMany({
    where: { source: { enabled: true } },
    orderBy: [{ publishedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }],
    take: limit,
    select: {
      id: true,
      title: true,
      author: true,
      summary: true,
      coverUrl: true,
      link: true,
      durationSec: true,
      publishedAt: true,
      source: { select: { id: true, title: true, kind: true } },
    },
  });

  return Promise.all(
    rows.map(async (row) => ({ ...row, coverUrl: await resolveCover(row.coverUrl) })),
  );
}

export async function getRssItem(id: string): Promise<RssItemView | null> {
  const row = await prisma.feedItem.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      author: true,
      summary: true,
      coverUrl: true,
      link: true,
      durationSec: true,
      publishedAt: true,
      source: { select: { id: true, title: true, kind: true } },
    },
  });
  if (!row) return null;
  return { ...row, coverUrl: await resolveCover(row.coverUrl) };
}
