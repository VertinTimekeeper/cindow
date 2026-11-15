import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { signedThumbUrl } from "./media-sign";

export type FeedItem = {
  id: string;
  title: string;
  coverUrl: string | null;
  durationSec: number;
  viewCount: number;
  danmakuCount: number;
  publishedAt: Date | null;
  author: { username: string; displayName: string; avatarUrl: string | null };
  category: { name: string; slug: string } | null;
};

export type FeedResult = {
  items: FeedItem[];
  nextCursor: string | null;
};

const FEED_SELECT = {
  id: true,
  title: true,
  coverUrl: true,
  durationSec: true,
  viewCount: true,
  danmakuCount: true,
  publishedAt: true,
  createdAt: true,
  author: { select: { username: true, displayName: true, avatarUrl: true } },
  category: { select: { name: true, slug: true } },
} satisfies Prisma.VideoSelect;

type CursorPayload = { t: string; id: string };

/** 游标是 base64url(JSON)，同时带 createdAt 与 id，避免翻页时漏行/重复 */
function encodeCursor(row: { id: string; createdAt: Date }): string {
  return Buffer.from(JSON.stringify({ t: row.createdAt.toISOString(), id: row.id })).toString("base64url");
}

function decodeCursor(raw: string | null | undefined): CursorPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<CursorPayload>;
    if (typeof parsed.id !== "string") return null;
    const t = typeof parsed.t === "string" && !Number.isNaN(Date.parse(parsed.t)) ? parsed.t : null;
    if (!t) return null;
    return { t, id: parsed.id };
  } catch {
    return null;
  }
}

export async function getFeed(opts: {
  q?: string;
  category?: string;
  author?: string;
  cursor?: string | null;
  limit?: number;
}): Promise<FeedResult> {
  const limit = Math.min(Math.max(opts.limit ?? 12, 1), 48);
  const where: Prisma.VideoWhereInput = {
    status: "published",
    visibility: "public",
    isHidden: false,
    isDeleted: false,
  };

  if (opts.q) {
    where.OR = [
      { title: { contains: opts.q } },
      { description: { contains: opts.q } },
      { tags: { some: { tag: { name: { contains: opts.q } } } } },
    ];
  }
  if (opts.category) where.category = { slug: opts.category };
  if (opts.author) where.author = { username: opts.author };

  // 台账「热榜的存废」已裁决不做热榜：首页、分区、搜索、个人页一律按 (created_at, id) 倒序。
  // 排序键与游标键必须是同一组字段，否则翻页会漏行或重复。
  const orderBy: Prisma.VideoOrderByWithRelationInput[] = [
    { createdAt: "desc" },
    { id: "desc" },
  ];

  const decoded = decodeCursor(opts.cursor);
  // 首屏 cursor 为空时显式得到 null，交给 Prisma 的类型推断
  const cursor: Prisma.VideoWhereUniqueInput | null = decoded
    ? { createdAt_id: { createdAt: new Date(decoded.t), id: decoded.id } }
    : null;

  // Prisma 的 findMany 会把条件编译成 $1/$2 参数，不使用 :name 占位符
  const rows = await prisma.video.findMany({
    where,
    orderBy,
    take: limit + 1,
    ...(cursor ? { cursor, skip: 1 } : {}),
    select: FEED_SELECT,
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  // 媒体路由强制签名，列表封面在服务端统一换成签过名的 thumb 地址
  const items: FeedItem[] = await Promise.all(
    page.map(async ({ createdAt: _createdAt, ...item }) => ({
      ...item,
      coverUrl: await signedThumbUrl(item.coverUrl),
    })),
  );
  const last = page[page.length - 1];

  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last) : null,
  };
}

export async function getCategories() {
  return prisma.category.findMany({ orderBy: { sort: "asc" } });
}

export async function getVideoDetail(id: string) {
  return prisma.video.findFirst({
    where: { id, isHidden: false, isDeleted: false },
    include: {
      author: true,
      category: true,
      sources: { orderBy: { height: "desc" } },
      tags: { include: { tag: true } },
    },
  });
}
