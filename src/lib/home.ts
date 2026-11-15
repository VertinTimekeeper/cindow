import { Prisma } from "@prisma/client";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { prisma } from "./db";
import { thumbUrl } from "./format";
import { canonicalMediaPath, mediaExpiresAt, mediaKeyFromPath } from "./media-sign";
import type { FeedResult } from "./queries";
import { MAX_TAG_FILTERS, type TagMode } from "./tags";

/**
 * 首页专用查询（不与其他页面共用，避免并行开发和口径互相牵连）。
 *
 * 取数原则：
 * 1. 每个区块一条 SQL：卡片所需的 Video / User / Category 用同一条 JOIN 取回，
 *    不在循环里补查作者或分区，也不套 `include` 让 Prisma 额外拆查询。
 * 2. 封面签名不逐张回查数据库：签名所需的 media_version 已经在卡片 SQL 里取出，
 *    由本文件的 signCover 直接算 HMAC（与 lib/media-sign 的签名口径一致）。
 * 3. 首页一次请求的目标 SQL 预算：会话 2 + 分区 1 + 偏好开关 1 + 继续观看 1 +
 *    偏好权重 1 + 推荐 2 + 新鲜 1 + 最新 1 + 标签条 1 + 随机入口存在性 1 ≈ 12 条。
 */

/** 继续观看：一条横向滚动只放 8 张，再多也不会有人滑到底 */
const CONTINUE_LIMIT = 8;
/**
 * 继续观看只看最近 7 天的记录。更早的半截进度在首页出现只会是噪音，
 * 完整历史仍在 /library/history 里，不受这个窗口影响。
 */
const CONTINUE_WINDOW_DAYS = 7;
/** 偏好权重只统计最近 60 天的观看；点赞/收藏视为长期口味，不设窗口 */
const TASTE_WINDOW_DAYS = 60;
/** 参与推荐的偏好上限：标签取前 12、分区取前 6，足够表达口味又不至于把条件摊得太散 */
const TASTE_TAG_LIMIT = 12;
const TASTE_CATEGORY_LIMIT = 6;
/** 先按发布时间取 40 条候选，再在内存里按权重排序取前 8（候选集固定，SQL 不随权重变化） */
const RECOMMEND_CANDIDATE_LIMIT = 40;
const RECOMMEND_LIMIT = 8;
const FRESH_WINDOW_HOURS = 24;
const FRESH_LIMIT = 8;
/** 最新发布首屏条数，与首页原有口径一致 */
const LATEST_LIMIT = 12;
/** 看到 95% 以上算看完；与 /api/library/history 的「未看完」阈值保持一致 */
const FINISHED_RATIO = 0.95;

/**
 * 横向区块最少条数。少于这个数就整块不渲染：
 * 1–2 张卡撑不起「一行横向滚动 + 查看全部」，看起来更像加载失败。
 * 继续观看是个人强相关的内容，不套这个阈值。
 */
export const HOME_ROW_MIN = 3;

export type HomeVideo = {
  id: string;
  title: string;
  coverUrl: string | null;
  durationSec: number;
  viewCount: number;
  publishedAt: Date | null;
  author: { username: string; displayName: string; avatarUrl: string | null };
  category: { name: string; slug: string } | null;
};

export type ContinueItem = HomeVideo & {
  progressSec: number;
  remainingSec: number;
  /** 0–100，用于封面底部的进度条 */
  percent: number;
};

export type TasteWeight = { id: string; name: string; slug: string; weight: number };

export type HomeTaste = {
  tags: TasteWeight[];
  categories: TasteWeight[];
  /** 权重最高的标签，用于「查看全部」的去向与一句可解释的说明 */
  topTag: TasteWeight | null;
  hasSignal: boolean;
  historyEnabled: boolean;
};

export type HomeContext = {
  historyEnabled: boolean;
  continueWatching: ContinueItem[];
  taste: HomeTaste;
};

type RawCardRow = {
  id: string;
  title: string;
  coverUrl: string | null;
  durationSec: number;
  viewCount: number;
  danmakuCount: number;
  publishedAt: Date | null;
  createdAt: Date;
  mediaVersion: number;
  categoryId: string | null;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  categoryName: string | null;
  categorySlug: string | null;
};

/**
 * 卡片列：首页四个区块 + 最新发布共用同一份字段，避免形状不一致。
 * 列名严格按 schema 的 @map：media_version、is_hidden、is_deleted 不能写成驼峰。
 */
const CARD_COLUMNS = Prisma.sql`
  v.id,
  v.title,
  v."coverUrl",
  v."durationSec",
  v."viewCount",
  v."danmakuCount",
  v."publishedAt",
  v."createdAt",
  v."media_version" AS "mediaVersion",
  v."categoryId",
  u.username,
  u."displayName",
  u."avatarUrl",
  c.name AS "categoryName",
  c.slug AS "categorySlug"
`;

/** 与 getFeed / 个人库保持同一套可见性口径：公开、已发布、未下架、未软删、作者未注销 */
const VISIBLE_VIDEO_SQL = Prisma.sql`
  v.status = 'published'
  AND v.visibility = 'public'
  AND v.is_hidden = false
  AND v.is_deleted = false
  AND u."is_deleted" = false
`;

/**
 * 媒体密钥读取：与 lib/media-sign 的优先级完全一致（文件优先，其次环境变量），
 * 60 秒缓存。这里只复制读密钥与算 HMAC 的部分，不复制任何回查数据库的逻辑。
 * 这样首页 36 张封面不会变成 36 条 `findFirst`。
 */
const KEY_CACHE_MS = 60_000;
let cachedKeys: { primary: string; secondary: string | null } | null = null;
let cachedAt = 0;

function loadSignKeys(): { primary: string; secondary: string | null } | null {
  if (Date.now() - cachedAt < KEY_CACHE_MS) return cachedKeys;

  let primary = process.env.MEDIA_SIGNING_KEY_PRIMARY?.trim() ?? "";
  let secondary = process.env.MEDIA_SIGNING_KEY_SECONDARY?.trim() ?? "";

  const keyFile = process.env.MEDIA_KEYS_FILE ?? "/var/data/cindow/secrets/media_keys.json";
  try {
    const parsed = JSON.parse(readFileSync(keyFile, "utf8")) as {
      primary?: unknown;
      secondary?: unknown;
    };
    if (typeof parsed.primary === "string" && parsed.primary.trim()) primary = parsed.primary.trim();
    if (typeof parsed.secondary === "string" && parsed.secondary.trim()) secondary = parsed.secondary.trim();
  } catch {
    // 文件不存在或格式错误时回退环境变量；两者都没有则视为未配置
  }

  cachedKeys = primary ? { primary, secondary: secondary || null } : null;
  cachedAt = Date.now();
  return cachedKeys;
}

/** 用卡片 SQL 里取到的 media_version 直接签名；失败一律返回 null，退回封面占位图 */
function signCover(coverUrl: string | null, mediaVersion: number, expires: number): string | null {
  const target = thumbUrl(coverUrl) ?? coverUrl;
  if (!target) return null;

  const keys = loadSignKeys();
  if (!keys) return null;

  const pathname = canonicalMediaPath(target);
  const mediaKey = mediaKeyFromPath(pathname);
  if (!mediaKey) return null;

  const payload = `${mediaKey}:${expires}:${mediaVersion}`;
  const sig = createHmac("sha256", keys.primary).update(payload).digest("base64url");
  return `${pathname}?expires=${expires}&sig=${sig}`;
}

function toHomeVideo(row: RawCardRow, expires: number): HomeVideo {
  return {
    id: row.id,
    title: row.title,
    coverUrl: signCover(row.coverUrl, row.mediaVersion, expires),
    durationSec: row.durationSec,
    viewCount: row.viewCount,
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
  };
}

function encodeCursor(row: { id: string; createdAt: Date }): string {
  return Buffer.from(JSON.stringify({ t: row.createdAt.toISOString(), id: row.id })).toString("base64url");
}

/**
 * 继续观看：一条 SQL 连表取回「最近 7 天、进度 < 95%、视频仍可见」的记录。
 * 排除已看完靠 SQL 里跨列比较，不在内存里先取一批再过滤——否则最近 20 条都看完时，
 * 更早的未看完记录会被误判成「没有继续观看」。
 */
async function getContinueWatching(userId: string): Promise<ContinueItem[]> {
  const since = new Date(Date.now() - CONTINUE_WINDOW_DAYS * 86_400_000);
  const rows = await prisma.$queryRaw<Array<RawCardRow & { progressSec: number }>>(Prisma.sql`
    SELECT ${CARD_COLUMNS}, h."progressSec"
    FROM "WatchHistory" h
    JOIN "Video" v ON v.id = h."videoId"
    JOIN "User" u ON u.id = v."authorId"
    LEFT JOIN "Category" c ON c.id = v."categoryId"
    WHERE h."userId" = ${userId}
      AND h."updatedAt" >= ${since}
      AND ${VISIBLE_VIDEO_SQL}
      AND v."durationSec" > 0
      AND h."progressSec" < v."durationSec" * ${FINISHED_RATIO}
    ORDER BY h."updatedAt" DESC
    LIMIT ${CONTINUE_LIMIT}
  `);

  const expires = mediaExpiresAt();
  return rows.map((row) => {
    const remainingSec = Math.max(0, row.durationSec - row.progressSec);
    return {
      ...toHomeVideo(row, expires),
      progressSec: row.progressSec,
      remainingSec,
      percent: Math.min(100, Math.round((row.progressSec / row.durationSec) * 100)),
    };
  });
}

type TasteRow = { kind: string; id: string; name: string; slug: string; weight: number };

/**
 * 口味权重（可解释的规则，不是机器学习）：
 * - 最近 60 天每看完/看过一个视频：该视频的每个标签、分区各 +1
 * - 点赞过：+2；收藏过：+3
 * - 同一个视频既看过又点赞又收藏时权重累加（反复互动本来就更能说明偏好）
 *
 * 历史开关关闭时（historyEnabled=false）不把 WatchHistory 拼进 UNION，
 * 首页既不读也不展示观看历史；点赞/收藏仍按用户主动行为计权。
 */
async function getTaste(userId: string, historyEnabled: boolean): Promise<HomeTaste> {
  const since = new Date(Date.now() - TASTE_WINDOW_DAYS * 86_400_000);
  const historySignal = historyEnabled
    ? Prisma.sql`
        SELECT "videoId", 1::float8 AS w
        FROM "WatchHistory"
        WHERE "userId" = ${userId} AND "updatedAt" >= ${since}
        UNION ALL
      `
    : Prisma.empty;

  const rows = await prisma.$queryRaw<TasteRow[]>(Prisma.sql`
    WITH signals AS (
      ${historySignal}
      SELECT "videoId", 2::float8 AS w FROM "VideoLike" WHERE "userId" = ${userId}
      UNION ALL
      SELECT "videoId", 3::float8 AS w FROM "Favorite" WHERE "userId" = ${userId}
    )
    SELECT 'tag' AS kind, t.id, t.name, t.slug, SUM(signals.w)::float8 AS weight
    FROM signals
    JOIN "VideoTag" vt ON vt."videoId" = signals."videoId"
    JOIN "Tag" t ON t.id = vt."tagId"
    GROUP BY t.id, t.name, t.slug
    UNION ALL
    SELECT 'category' AS kind, c.id, c.name, c.slug, SUM(signals.w)::float8 AS weight
    FROM signals
    JOIN "Video" v ON v.id = signals."videoId"
    JOIN "Category" c ON c.id = v."categoryId"
    GROUP BY c.id, c.name, c.slug
    ORDER BY kind, weight DESC
  `);

  const tags = rows.filter((row) => row.kind === "tag").slice(0, TASTE_TAG_LIMIT);
  const categories = rows.filter((row) => row.kind === "category").slice(0, TASTE_CATEGORY_LIMIT);

  return {
    tags,
    categories,
    topTag: tags[0] ?? null,
    hasSignal: tags.length > 0 || categories.length > 0,
    historyEnabled,
  };
}

/**
 * 首页上下文：开关、继续观看、口味权重。
 * 先读一次 historyEnabled，再并行取两件事；开关关闭时继续观看那条 SQL 根本不发。
 */
export async function getHomeContext(userId: string): Promise<HomeContext> {
  const prefs = await prisma.user.findUnique({
    where: { id: userId },
    select: { historyEnabled: true },
  });
  const historyEnabled = prefs?.historyEnabled ?? true;

  const [continueWatching, taste] = await Promise.all([
    historyEnabled ? getContinueWatching(userId) : Promise.resolve([]),
    getTaste(userId, historyEnabled),
  ]);

  return { historyEnabled, continueWatching, taste };
}

type CandidateRow = RawCardRow & { categoryId: string | null };
type CandidateTagRow = { videoId: string; tagId: string };

/**
 * 为你推荐：SQL 只负责按「偏好分区 / 偏好标签」圈出最近 40 条候选，
 * 真正的排序在内存里做，规则是：
 *   得分 = 分区权重 × 2 + 命中标签的权重之和
 * 同分时发布时间新的在前。没有权重信号时整块不渲染，不用播放量等指标兜底
 * （台账明确不做热榜，播放量排序会变成事实上的热榜）。
 *
 * 已看过的视频不进推荐；历史关闭时不查 WatchHistory，也就不做这条排除。
 */
export async function getRecommendedVideos(userId: string, taste: HomeTaste): Promise<HomeVideo[]> {
  if (!taste.hasSignal) return [];

  const categoryIds = taste.categories.map((item) => item.id);
  const tagIds = taste.tags.map((item) => item.id);
  if (categoryIds.length === 0 && tagIds.length === 0) return [];

  const affinityParts: Prisma.Sql[] = [];
  if (categoryIds.length > 0) {
    affinityParts.push(Prisma.sql`v."categoryId" IN (${Prisma.join(categoryIds)})`);
  }
  if (tagIds.length > 0) {
    affinityParts.push(
      Prisma.sql`EXISTS (
        SELECT 1 FROM "VideoTag" vt
        WHERE vt."videoId" = v.id AND vt."tagId" IN (${Prisma.join(tagIds)})
      )`,
    );
  }

  const notWatched = taste.historyEnabled
    ? Prisma.sql`AND NOT EXISTS (
        SELECT 1 FROM "WatchHistory" wh
        WHERE wh."videoId" = v.id AND wh."userId" = ${userId}
      )`
    : Prisma.empty;

  const candidates = await prisma.$queryRaw<CandidateRow[]>(Prisma.sql`
    SELECT ${CARD_COLUMNS}
    FROM "Video" v
    JOIN "User" u ON u.id = v."authorId"
    LEFT JOIN "Category" c ON c.id = v."categoryId"
    WHERE ${VISIBLE_VIDEO_SQL}
      ${notWatched}
      AND (${Prisma.join(affinityParts, " OR ")})
    ORDER BY v."createdAt" DESC, v.id DESC
    LIMIT ${RECOMMEND_CANDIDATE_LIMIT}
  `);
  if (candidates.length === 0) return [];

  // 候选视频命中了哪些偏好标签：一条 SQL 取回，避免逐条 include tags
  const matchedTags = tagIds.length
    ? await prisma.$queryRaw<CandidateTagRow[]>(Prisma.sql`
        SELECT vt."videoId", vt."tagId"
        FROM "VideoTag" vt
        WHERE vt."videoId" IN (${Prisma.join(candidates.map((row) => row.id))})
          AND vt."tagId" IN (${Prisma.join(tagIds)})
      `)
    : [];

  const tagWeight = new Map(taste.tags.map((tag) => [tag.id, tag.weight]));
  const categoryWeight = new Map(taste.categories.map((category) => [category.id, category.weight]));

  const tagScore = new Map<string, number>();
  for (const row of matchedTags) {
    tagScore.set(row.videoId, (tagScore.get(row.videoId) ?? 0) + (tagWeight.get(row.tagId) ?? 0));
  }

  const ranked = candidates
    .map((row) => ({
      row,
      score:
        (row.categoryId ? (categoryWeight.get(row.categoryId) ?? 0) * 2 : 0) +
        (tagScore.get(row.id) ?? 0),
    }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.row.createdAt.getTime() - a.row.createdAt.getTime() ||
        (a.row.id < b.row.id ? 1 : -1),
    )
    .slice(0, RECOMMEND_LIMIT);

  const expires = mediaExpiresAt();
  return ranked.map(({ row }) => toHomeVideo(row, expires));
}

/** 新鲜：publishedAt 在 24 小时内的稿件，按发布时间倒序；不足 HOME_ROW_MIN 由页面整块隐藏 */
export async function getFreshVideos(limit = FRESH_LIMIT): Promise<HomeVideo[]> {
  const since = new Date(Date.now() - FRESH_WINDOW_HOURS * 3_600_000);
  const rows = await prisma.$queryRaw<RawCardRow[]>(Prisma.sql`
    SELECT ${CARD_COLUMNS}
    FROM "Video" v
    JOIN "User" u ON u.id = v."authorId"
    LEFT JOIN "Category" c ON c.id = v."categoryId"
    WHERE ${VISIBLE_VIDEO_SQL}
      AND v."publishedAt" IS NOT NULL
      AND v."publishedAt" >= ${since}
    ORDER BY v."publishedAt" DESC, v.id DESC
    LIMIT ${limit}
  `);

  const expires = mediaExpiresAt();
  return rows.map((row) => toHomeVideo(row, expires));
}

/**
 * 单标签条件：与 getFeed 同语义——slug 精确匹配走唯一索引，name 兼容用户直接传中文，
 * 大小写不敏感。用 EXISTS 而不是 JOIN，避免同一个视频命中多个标签时出现重复行。
 */
function tagExists(tag: string): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "VideoTag" vt
    JOIN "Tag" t ON t.id = vt."tagId"
    WHERE vt."videoId" = v.id
      AND (t.slug = ${tag} OR lower(t.name) = lower(${tag}))
  )`;
}

export type LatestFeedOptions = {
  limit?: number;
  /** 标签 slug 或名称；空数组等于不筛 */
  tags?: string[];
  /** all = 同时带所有这些标签（默认），any = 命中任意一个 */
  tagMode?: TagMode;
};

/**
 * 最新发布的首屏。游标口径与 lib/queries.ts 的 getFeed 完全一致：
 * base64url(JSON{t: createdAt, id})，排序键 (createdAt DESC, id DESC)。
 * 这样 VideoFeed 触底后请求 /api/videos 时能无缝接上，不会漏行或重复。
 * 标签条件也必须与 getFeed 一致，否则首屏与分页会错位。
 */
export async function getLatestFeed({
  limit = LATEST_LIMIT,
  tags = [],
  tagMode = "all",
}: LatestFeedOptions = {}): Promise<FeedResult> {
  const take = Math.min(Math.max(limit, 1), 24);
  const normalizedTags = tags
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, MAX_TAG_FILTERS);
  const tagFilter =
    normalizedTags.length === 0
      ? Prisma.empty
      : tagMode === "any"
        ? Prisma.sql`AND (${Prisma.join(normalizedTags.map(tagExists), " OR ")})`
        : Prisma.sql`AND ${Prisma.join(normalizedTags.map(tagExists), " AND ")}`;

  const rows = await prisma.$queryRaw<RawCardRow[]>(Prisma.sql`
    SELECT ${CARD_COLUMNS}
    FROM "Video" v
    JOIN "User" u ON u.id = v."authorId"
    LEFT JOIN "Category" c ON c.id = v."categoryId"
    WHERE v.status = 'published'
      AND v.visibility = 'public'
      AND v.is_hidden = false
      AND v.is_deleted = false
      ${tagFilter}
    ORDER BY v."createdAt" DESC, v.id DESC
    LIMIT ${take + 1}
  `);

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const expires = mediaExpiresAt();

  const items = page.map((row) => ({
    ...toHomeVideo(row, expires),
    danmakuCount: row.danmakuCount,
  }));

  const last = page[page.length - 1];
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last) : null,
  };
}

/**
 * 是否还有任何可播放的公开稿件。只用于「随机看一条」在空库时置灰：
 * 用 LIMIT 1 的存在性查询，不为了一个按钮去 count 全表。
 */
export async function hasPublishedVideo(): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT v.id
    FROM "Video" v
    JOIN "User" u ON u.id = v."authorId"
    WHERE ${VISIBLE_VIDEO_SQL}
    LIMIT 1
  `);
  return rows.length > 0;
}
