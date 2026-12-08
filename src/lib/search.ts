import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { signedThumbUrl } from "./media-sign";
import { MAX_TAG_FILTERS, type TagFacet, type TagMode } from "./tags";
import {
  FULLWIDTH_CHARS,
  HALFWIDTH_CHARS,
  foldText,
  normalizeQuery,
  tokenizeQuery,
} from "./search-text";

export type SearchTag = { name: string; slug: string };

export type SearchItem = {
  id: string;
  title: string;
  description: string;
  coverUrl: string | null;
  durationSec: number;
  viewCount: number;
  danmakuCount: number;
  publishedAt: Date | null;
  author: { username: string; displayName: string; avatarUrl: string | null };
  category: { name: string; slug: string } | null;
  tags: SearchTag[];
};

export type SearchResult = {
  items: SearchItem[];
  nextCursor: string | null;
};

export type SearchOptions = {
  q: string;
  tags?: string[];
  tagMode?: TagMode;
  cursor?: string | null;
  limit?: number;
};

const SEARCH_SELECT = {
  id: true,
  title: true,
  description: true,
  coverUrl: true,
  durationSec: true,
  viewCount: true,
  danmakuCount: true,
  publishedAt: true,
  author: { select: { username: true, displayName: true, avatarUrl: true } },
  category: { select: { name: true, slug: true } },
  tags: { select: { tag: { select: { name: true, slug: true } } } },
} satisfies Prisma.VideoSelect;

const VISIBLE = Prisma.sql`
  v.status = 'published'
  AND v.visibility = 'public'
  AND v.is_hidden = false
  AND v.is_deleted = false
`;

/**
 * 与 PostgreSQL 侧完全一致的全半角/大小写折叠。
 * 表达式在 SQL 里做一次，后续匹配与打分都复用同一列，避免逐条件重复 translate。
 */
const TITLE_NORM = Prisma.sql`lower(translate(v.title, ${FULLWIDTH_CHARS}, ${HALFWIDTH_CHARS}))`;
const DESCRIPTION_NORM = Prisma.sql`lower(translate(v.description, ${FULLWIDTH_CHARS}, ${HALFWIDTH_CHARS}))`;
const AUTHOR_NORM = Prisma.sql`lower(translate(u."displayName" || ' ' || u.username, ${FULLWIDTH_CHARS}, ${HALFWIDTH_CHARS}))`;

/**
 * 标签文本先按视频聚合一次再 LEFT JOIN，而不是逐行相关子查询。
 * 50 条视频时两种写法都很快；数据量上来后，逐行子查询会随行数线性放大。
 */
const TAG_JOIN = Prisma.sql`
  LEFT JOIN (
    SELECT vt."videoId" AS video_id, string_agg(t.name || ' ' || t.slug, ' ') AS tags_text
    FROM "VideoTag" vt
    JOIN "Tag" t ON t.id = vt."tagId"
    GROUP BY vt."videoId"
  ) tagg ON tagg.video_id = v.id
`;
const TAG_NORM = Prisma.sql`lower(translate(COALESCE(tagg.tags_text, ''), ${FULLWIDTH_CHARS}, ${HALFWIDTH_CHARS}))`;

/** LIKE 参数要转义通配符：query 里的 % 和 _ 只能按字面匹配 */
function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
}

function tagCondition(tag: string): Prisma.Sql {
  const folded = foldText(tag).trim();
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM "VideoTag" fvt
    JOIN "Tag" ft ON ft.id = fvt."tagId"
    WHERE fvt."videoId" = v.id
      AND (
        lower(ft.slug) = ${folded}
        OR lower(translate(ft.name, ${FULLWIDTH_CHARS}, ${HALFWIDTH_CHARS})) = ${folded}
      )
  )`;
}

function tagWhere(tags: string[], tagMode: TagMode): Prisma.Sql {
  if (tags.length === 0) return Prisma.empty;
  const conditions = tags.map(tagCondition);
  return tagMode === "any"
    ? Prisma.sql`AND (${Prisma.join(conditions, " OR ")})`
    : Prisma.sql`AND ${Prisma.join(conditions, " AND ")}`;
}

function tokenConditions(tokens: string[], searchText: Prisma.Sql): Prisma.Sql[] {
  return tokens.map(
    (token) => Prisma.sql`${searchText} LIKE ${likePattern(token)} ESCAPE '\\'`,
  );
}

type CursorPayload = {
  t: string;
  id: string;
  /** 归一化后的关键词，换词后旧游标直接作废 */
  q?: string;
};

type SearchRow = {
  id: string;
  createdAt: Date;
};

function encodeCursor(row: SearchRow, keyword: string): string {
  const payload: CursorPayload = {
    t: row.createdAt.toISOString(),
    id: row.id,
    q: keyword,
  };
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

/**
 * 游标与关键词绑定：换词后旧游标指向另一套结果集，继续翻页会漏行/错位，
 * 因此直接判为无效并回到第一页。
 */
function decodeCursor(raw: string | null | undefined, keyword: string): CursorPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<CursorPayload>;
    if (typeof parsed.id !== "string" || typeof parsed.t !== "string") return null;
    if (Number.isNaN(Date.parse(parsed.t))) return null;
    if (parsed.q !== undefined && parsed.q !== keyword) return null;
    return parsed as CursorPayload;
  } catch {
    return null;
  }
}

function cursorWhere(cursor: CursorPayload | null): Prisma.Sql {
  if (!cursor) return Prisma.empty;
  const at = new Date(cursor.t);
  return Prisma.sql`WHERE ("createdAt", id) < (${at}, ${cursor.id})`;
}

function normalizeTags(tags: string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags ?? []) {
    const tag = raw.trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= MAX_TAG_FILTERS) break;
  }
  return out;
}

/**
 * 搜索主体。
 *
 * 一次查询内完成：归一化列 → 关键词词元匹配 → 按 (createdAt, id) 倒序分页。
 * 关键词与标签都在同一层过滤，标签的 all/any 语义沿用 tags.ts 的约定。
 */
export async function getSearchResults(opts: SearchOptions): Promise<SearchResult> {
  const keyword = normalizeQuery(opts.q);
  const tokens = tokenizeQuery(keyword);
  const tags = normalizeTags(opts.tags);

  // 关键词与标签至少要有一个：前者为空串、后者为空数组时，结果没有意义
  if (tokens.length === 0 && tags.length === 0) return { items: [], nextCursor: null };

  const tagMode: TagMode = opts.tagMode === "any" ? "any" : "all";
  const rawLimit = Number(opts.limit ?? 12);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 48) : 12;

  const cursor = decodeCursor(opts.cursor, keyword);
  // 词元匹配作用在 base CTE 里已经拼好的列上；这里若引用 norm 的内部别名，
  // 到了 base 作用域会变成「列不存在」，关键词搜索整条 SQL 都会失败。
  const searchText = Prisma.sql`search_text`;
  // 只有标签、没有关键词时不做词元过滤，直接按标签条件与时间排序出结果
  const tokenWhere =
    tokens.length > 0
      ? Prisma.sql`WHERE ${Prisma.join(tokenConditions(tokens, searchText), " AND ")}`
      : Prisma.empty;

  const rows = await prisma.$queryRaw<SearchRow[]>(Prisma.sql`
    WITH norm AS MATERIALIZED (
      SELECT
        v.id,
        v."createdAt",
        ${TITLE_NORM} AS title_norm,
        ${DESCRIPTION_NORM} AS description_norm,
        ${AUTHOR_NORM} AS author_norm,
        ${TAG_NORM} AS tags_norm
      FROM "Video" v
      JOIN "User" u ON u.id = v."authorId"
      ${TAG_JOIN}
      WHERE ${VISIBLE}
      ${tagWhere(tags, tagMode)}
    ),
    base AS (
      SELECT
        id,
        "createdAt",
        (title_norm || ' ' || description_norm || ' ' || author_norm || ' ' || tags_norm) AS search_text
      FROM norm
    ),
    matched AS (
      SELECT id, "createdAt"
      FROM base
      ${tokenWhere}
    )
    SELECT id, "createdAt"
    FROM matched
    ${cursorWhere(cursor)}
    ORDER BY "createdAt" DESC, id DESC
    LIMIT ${limit + 1}
  `);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  if (page.length === 0) return { items: [], nextCursor: null };

  const videos = await prisma.video.findMany({
    where: { id: { in: page.map((row) => row.id) } },
    select: SEARCH_SELECT,
  });
  const byId = new Map(videos.map((video) => [video.id, video]));

  const items = (
    await Promise.all(
      page.map(async (row): Promise<SearchItem | null> => {
        const video = byId.get(row.id);
        if (!video) return null;
        return {
          id: video.id,
          title: video.title,
          description: video.description,
          coverUrl: await signedThumbUrl(video.coverUrl),
          durationSec: video.durationSec,
          viewCount: video.viewCount,
          danmakuCount: video.danmakuCount,
          publishedAt: video.publishedAt,
          author: video.author,
          category: video.category,
          tags: dedupeTags(video.tags.map((entry) => entry.tag)),
        };
      }),
    )
  ).filter((item): item is SearchItem => item !== null);

  const last = page[page.length - 1];
  return {
    items,
    nextCursor: hasMore ? encodeCursor(last, keyword) : null,
  };
}

function dedupeTags(tags: SearchTag[]): SearchTag[] {
  const seen = new Set<string>();
  return tags.filter((tag) => {
    if (seen.has(tag.slug)) return false;
    seen.add(tag.slug);
    return true;
  });
}

type TagCountRow = { name: string; slug: string; count: number };

/**
 * 标签条：统计当前关键词范围内每个标签有多少可筛视频。
 * 与 getFeed 的标签条同口径——只带关键词、不带当前标签条件，
 * 勾选标签时计数不会塌成 0。
 */
export async function getSearchTagFacets(opts: { q?: string; limit?: number }): Promise<TagFacet[]> {
  const keyword = normalizeQuery(opts.q ?? "");
  const tokens = tokenizeQuery(keyword);
  const rawTake = Number(opts.limit ?? 60);
  const take = Number.isFinite(rawTake) ? Math.min(Math.max(Math.trunc(rawTake), 1), 200) : 60;

  const base = Prisma.sql`
    WITH norm AS MATERIALIZED (
      SELECT
        v.id,
        ${TITLE_NORM} AS title_norm,
        ${DESCRIPTION_NORM} AS description_norm,
        ${AUTHOR_NORM} AS author_norm,
        ${TAG_NORM} AS tags_norm
      FROM "Video" v
      JOIN "User" u ON u.id = v."authorId"
      ${TAG_JOIN}
      WHERE ${VISIBLE}
    ),
    base AS (
      SELECT
        id,
        (title_norm || ' ' || description_norm || ' ' || author_norm || ' ' || tags_norm) AS search_text
      FROM norm
    )
    SELECT t.name, t.slug, COUNT(*)::int AS count
    FROM "Tag" t
    JOIN "VideoTag" vt ON vt."tagId" = t.id
    JOIN base b ON b.id = vt."videoId"
  `;

  const tokenFilter =
    tokens.length > 0
      ? Prisma.sql`WHERE ${Prisma.join(
          tokenConditions(tokens, Prisma.sql`b.search_text`),
          " AND ",
        )}`
      : Prisma.empty;

  const rows = await prisma.$queryRaw<TagCountRow[]>(Prisma.sql`
    ${base}
    ${tokenFilter}
    GROUP BY t.name, t.slug
    ORDER BY "count" DESC, t.name ASC
    LIMIT ${take}
  `);

  return rows
    .map((row) => ({ name: row.name, slug: row.slug, count: Number(row.count) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-Hans-CN"));
}

/** 空结果页的热门标签出口：全站可见视频里出现最多的标签 */
export async function getPopularSearchTags(limit = 8): Promise<TagFacet[]> {
  return getSearchTagFacets({ limit });
}
