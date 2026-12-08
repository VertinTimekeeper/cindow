import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { signedThumbUrl } from "./media-sign";
import { MAX_TAG_FILTERS, type TagFacet, type TagMode } from "./tags";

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

/** 列表卡片一行：与 getFeed 的 SQL 列一一对应。mediaVersion 供封面签名直接使用，避免按路径回查 */
type FeedRow = {
  id: string;
  title: string;
  coverUrl: string | null;
  durationSec: number;
  viewCount: number;
  danmakuCount: number;
  publishedAt: Date | null;
  createdAt: Date;
  mediaVersion: number;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  categoryName: string | null;
  categorySlug: string | null;
};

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

export type FeedOptions = {
  q?: string;
  category?: string;
  author?: string;
  /** 一个或多个标签，按 slug 或名称匹配；空数组等于不筛 */
  tags?: string[];
  /** all = 同时带所有这些标签（默认），any = 命中任意一个 */
  tagMode?: TagMode;
  cursor?: string | null;
  limit?: number;
};

/**
 * 标签条件：slug 走唯一索引精确匹配，name 用 ILIKE 兼容用户直接传中文标签。
 * 形状与 Prisma 关系过滤编译出的 EXISTS 一致，all/any 语义见 tags.ts。
 */
function tagCondition(tag: string): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "VideoTag" fvt
    JOIN "Tag" ft ON ft.id = fvt."tagId"
    WHERE fvt."videoId" = v.id
      AND (ft.slug = ${tag} OR ft.name ILIKE ${tag})
  )`;
}

export async function getFeed(opts: FeedOptions): Promise<FeedResult> {
  const limit = Math.min(Math.max(opts.limit ?? 12, 1), 48);
  const filters: Prisma.Sql[] = [];

  // 关键词：与 Prisma contains 的编译结果一致（LIKE '%q%'，不转义通配符）
  if (opts.q) {
    const like = `%${opts.q}%`;
    filters.push(Prisma.sql`(
      v.title LIKE ${like}
      OR v.description LIKE ${like}
      OR EXISTS (
        SELECT 1 FROM "VideoTag" qvt
        JOIN "Tag" qt ON qt.id = qvt."tagId"
        WHERE qvt."videoId" = v.id AND qt.name LIKE ${like}
      )
    )`);
  }

  const tags = (opts.tags ?? []).map((tag) => tag.trim()).filter(Boolean).slice(0, MAX_TAG_FILTERS);
  if (tags.length > 0) {
    const clauses = tags.map(tagCondition);
    filters.push(
      (opts.tagMode ?? "all") === "any"
        ? Prisma.sql`(${Prisma.join(clauses, " OR ")})`
        : Prisma.join(clauses, " AND "),
    );
  }

  if (opts.category) {
    filters.push(Prisma.sql`v."categoryId" = (SELECT id FROM "Category" WHERE slug = ${opts.category})`);
  }
  if (opts.author) {
    filters.push(Prisma.sql`v."authorId" = (SELECT id FROM "User" WHERE username = ${opts.author})`);
  }

  // 台账「热榜的存废」已裁决不做热榜：一律按 (createdAt, id) 倒序。
  // 排序键与游标键是同一组字段；有游标时用行值比较做 tuple seek，
  // 翻到第 1 万条也只读 13 行，而不是从最新往回扫并丢弃 1 万行。
  const decoded = decodeCursor(opts.cursor);
  const seek = decoded
    ? Prisma.sql`AND (v."createdAt", v.id) < (${new Date(decoded.t)}, ${decoded.id})`
    : Prisma.empty;

  const rows = await prisma.$queryRaw<FeedRow[]>(Prisma.sql`
    SELECT
      v.id,
      v.title,
      v."coverUrl",
      v."durationSec",
      v."viewCount",
      v."danmakuCount",
      v."publishedAt",
      v."createdAt",
      v."media_version" AS "mediaVersion",
      u.username,
      u."displayName",
      u."avatarUrl",
      c.name AS "categoryName",
      c.slug AS "categorySlug"
    FROM "Video" v
    JOIN "User" u ON u.id = v."authorId"
    LEFT JOIN "Category" c ON c.id = v."categoryId"
    WHERE v.status = 'published'
      AND v.visibility = 'public'
      AND v.is_hidden = false
      AND v.is_deleted = false
      ${filters.length > 0 ? Prisma.sql`AND ${Prisma.join(filters, " AND ")}` : Prisma.empty}
      ${seek}
    ORDER BY v."createdAt" DESC, v.id DESC
    LIMIT ${limit + 1}
  `);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  // 封面签名直接吃 SQL 里取到的 media_version：不再按路径回查 Video（旧实现每张一次全表 LIKE）
  const items: FeedItem[] = await Promise.all(
    page.map(async (row) => ({
      id: row.id,
      title: row.title,
      coverUrl: await signedThumbUrl(row.coverUrl, row.mediaVersion),
      durationSec: row.durationSec,
      viewCount: row.viewCount,
      danmakuCount: row.danmakuCount,
      publishedAt: row.publishedAt,
      author: {
        username: row.username,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
      },
      category:
        row.categoryName && row.categorySlug
          ? { name: row.categoryName, slug: row.categorySlug }
          : null,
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

/** 标签条一次最多列出的标签数；再多的标签用户也不会逐个点 */
const TAG_FACET_LIMIT = 60;

/**
 * 标签条：按当前分区 / 关键词统计可筛标签与条数。
 *
 * 计数刻意只带分区与关键词、不带当前标签条件——勾选标签时条数不会跟着塌成 0，
 * 用户能一直看清每个标签在这个范围内有多少内容。可见性与 getFeed 保持同一套口径。
 */
export async function getTagFacets(opts: { category?: string; q?: string; limit?: number }): Promise<TagFacet[]> {
  const where: Prisma.VideoWhereInput = {
    status: "published",
    visibility: "public",
    isHidden: false,
    isDeleted: false,
  };
  if (opts.category) where.category = { slug: opts.category };
  if (opts.q) {
    where.OR = [
      { title: { contains: opts.q } },
      { description: { contains: opts.q } },
      { tags: { some: { tag: { name: { contains: opts.q } } } } },
    ];
  }

  // VideoTag 的 (videoId, tagId) 联合主键保证每组行数就是视频数，直接按 tagId 聚合即可
  const grouped = await prisma.videoTag.groupBy({
    by: ["tagId"],
    where: { video: where },
    _count: { videoId: true },
    orderBy: { _count: { videoId: "desc" } },
    take: Math.min(Math.max(opts.limit ?? TAG_FACET_LIMIT, 1), 200),
  });
  if (grouped.length === 0) return [];

  const tags = await prisma.tag.findMany({
    where: { id: { in: grouped.map((row) => row.tagId) } },
    select: { id: true, name: true, slug: true },
  });
  const byId = new Map(tags.map((tag) => [tag.id, tag]));

  return grouped
    .flatMap((row) => {
      const tag = byId.get(row.tagId);
      return tag ? [{ name: tag.name, slug: tag.slug, count: row._count.videoId }] : [];
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-Hans-CN"));
}

/**
 * 视频详情。传 viewerId 时附带该用户的续播点，换设备进详情页可直接从 viewerProgress 恢复；
 * 用户关掉观看历史（historyEnabled=false）时返回 null，不拿旧记录续播。
 */
export async function getVideoDetail(id: string, viewerId?: string) {
  const video = await prisma.video.findFirst({
    where: { id, isHidden: false, isDeleted: false },
    include: {
      // 只取页面真正需要的作者字段，避免把 email / passwordHash 等带进详情对象
      author: { select: { username: true, displayName: true, avatarUrl: true } },
      category: true,
      sources: { orderBy: { height: "desc" } },
      tags: { include: { tag: true } },
    },
  });
  if (!video) return null;

  if (!viewerId) return { ...video, viewerProgress: null };

  const [progress, viewer] = await Promise.all([
    prisma.watchHistory.findUnique({
      where: { userId_videoId: { userId: viewerId, videoId: id } },
      select: { progressSec: true, updatedAt: true },
    }),
    prisma.user.findUnique({ where: { id: viewerId }, select: { historyEnabled: true } }),
  ]);

  return {
    ...video,
    viewerProgress: viewer?.historyEnabled && progress
      ? { progressSec: progress.progressSec, updatedAt: progress.updatedAt }
      : null,
  };
}
