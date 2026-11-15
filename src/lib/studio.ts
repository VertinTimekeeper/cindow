import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { signedThumbUrl } from "./media-sign";

/**
 * 创作中心专用查询。
 *
 * 统计口径（必须与前台播放页一致）：
 * - 只计入 status = published、isHidden = false、isDeleted = false、作者未注销的稿件；
 * - 软删、未发布（processing / draft / rejected / failed）、管理员下架都不计入播放与互动总量；
 * - unlisted / private 仍计入：播放页对它们照常累加 Video.viewCount，只有下架或软删才 404。
 *   前台 feed 额外要求 visibility = public，那是「曝光」口径，不是「播放计数」口径，不能混用。
 *
 * 所有统计都走数据库聚合（aggregate / groupBy / SQL COUNT），不把明细行拉回内存求和。
 */
export const STUDIO_COUNTABLE_VIDEO: Prisma.VideoWhereInput = {
  status: "published",
  isHidden: false,
  isDeleted: false,
  author: { isDeleted: false },
};

const DAY_MS = 24 * 60 * 60 * 1000;
// 站点时区固定 Asia/Shanghai（UTC+8，无夏令时），按天分桶与页面「今天」用同一把尺子
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 某时刻在站点时区的日期键，形如 2026-11-15 */
function shanghaiDayKey(ms: number): string {
  return new Date(ms + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
}

/** 站点时区某一天的 00:00 对应的 UTC 时刻 */
function startOfShanghaiDay(ms: number): Date {
  const local = ms + SHANGHAI_OFFSET_MS;
  return new Date(Math.floor(local / DAY_MS) * DAY_MS - SHANGHAI_OFFSET_MS);
}

export type StudioJob = {
  status: string;
  progress: number;
  attempts: number;
  lastError: string | null;
};

export type StudioVideo = {
  id: string;
  title: string;
  status: string;
  visibility: string;
  isHidden: boolean;
  cover: string | null;
  durationSec: number;
  viewCount: number;
  likeCount: number;
  coinCount: number;
  favoriteCount: number;
  commentCount: number;
  danmakuCount: number;
  createdAt: Date;
  publishedAt: Date | null;
  updatedAt: Date;
  job: StudioJob | null;
};

const STUDIO_LIST_SELECT = {
  id: true,
  title: true,
  status: true,
  visibility: true,
  isHidden: true,
  coverUrl: true,
  mediaVersion: true,
  durationSec: true,
  viewCount: true,
  likeCount: true,
  coinCount: true,
  favoriteCount: true,
  commentCount: true,
  danmakuCount: true,
  createdAt: true,
  publishedAt: true,
  updatedAt: true,
  transcodeJob: {
    select: { status: true, progress: true, attempts: true, lastError: true },
  },
} satisfies Prisma.VideoSelect;

/** 单页拉取的最大稿件数；超过时页面提示只显示最近 N 条，不做假分页 */
export const STUDIO_LIST_LIMIT = 100;

/**
 * 稿件列表。封面签名所需的 mediaVersion 已随行取出，签名不再逐条回查数据库，
 * 避免「50 条稿件 → 50 次媒体验签查询」的 N+1。
 */
export async function getStudioVideos(userId: string): Promise<StudioVideo[]> {
  const rows = await prisma.video.findMany({
    where: { authorId: userId, isDeleted: false },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: STUDIO_LIST_LIMIT,
    select: STUDIO_LIST_SELECT,
  });

  return Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      visibility: row.visibility,
      isHidden: row.isHidden,
      cover: await signedThumbUrl(row.coverUrl, row.mediaVersion),
      durationSec: row.durationSec,
      viewCount: row.viewCount,
      likeCount: row.likeCount,
      coinCount: row.coinCount,
      favoriteCount: row.favoriteCount,
      commentCount: row.commentCount,
      danmakuCount: row.danmakuCount,
      createdAt: row.createdAt,
      publishedAt: row.publishedAt,
      updatedAt: row.updatedAt,
      job: row.transcodeJob,
    })),
  );
}

export type StudioTotals = {
  totalVideos: number;
  published: number;
  processing: number;
  failed: number;
  takenDown: number;
  draft: number;
  views: number;
  likes: number;
  coins: number;
  comments: number;
};

/**
 * 顶部数据条。与列表分开取数：
 * - 计数按 (status, isHidden) 聚合，不把行拉回来数；
 * - 播放/互动总量只累计 STUDIO_COUNTABLE_VIDEO（与前台播放口径一致）。
 */
export async function getStudioTotals(userId: string): Promise<StudioTotals> {
  const [aggregate, grouped] = await Promise.all([
    prisma.video.aggregate({
      where: { authorId: userId, ...STUDIO_COUNTABLE_VIDEO },
      _count: { _all: true },
      _sum: { viewCount: true, likeCount: true, coinCount: true, commentCount: true },
    }),
    prisma.video.groupBy({
      by: ["status", "isHidden"],
      where: { authorId: userId, isDeleted: false },
      _count: { _all: true },
    }),
  ]);

  const byKey = new Map(grouped.map((row) => [`${row.status}:${row.isHidden}`, row._count._all]));
  const countOf = (...keys: string[]) => keys.reduce((sum, key) => sum + (byKey.get(key) ?? 0), 0);

  return {
    totalVideos: grouped.reduce((sum, row) => sum + row._count._all, 0),
    // 已下架是 isHidden，优先于 status：管理员下架的已发布稿件只算下架，不算已发布
    takenDown: grouped.filter((row) => row.isHidden).reduce((sum, row) => sum + row._count._all, 0),
    published: countOf("published:false"),
    processing: countOf("processing:false"),
    // 「没成功发布」合计：failed 是转码失败，rejected 是审核未通过；两个状态在列表里分开显示
    failed: countOf("rejected:false", "failed:false"),
    draft: countOf("draft:false"),
    views: aggregate._sum.viewCount ?? 0,
    likes: aggregate._sum.likeCount ?? 0,
    coins: aggregate._sum.coinCount ?? 0,
    comments: aggregate._sum.commentCount ?? 0,
  };
}

export type StudioStatusTone = "neutral" | "success" | "warn" | "danger";

/** 列表与详情共用的状态文案；下架优先于生命周期状态 */
export function studioStatusView(
  video: Pick<StudioVideo, "status" | "isHidden" | "job">,
): { text: string; tone: StudioStatusTone } {
  if (video.isHidden) return { text: "已被管理员下架", tone: "danger" };
  if (video.status === "processing") return { text: "转码中", tone: "warn" };
  if (video.status === "rejected" || video.status === "failed" || video.job?.status === "failed") {
    // rejected 是审核结论（内容没过审），failed 是转码故障（改文件/重传才有用），两种说法不能互换
    return { text: video.status === "rejected" ? "未通过审核" : "转码失败", tone: "danger" };
  }
  if (video.status === "published") return { text: "已发布", tone: "success" };
  return { text: "草稿", tone: "neutral" };
}

export type StudioGroup = "published" | "processing" | "failed" | "takenDown" | "draft";

export const STUDIO_GROUP_ORDER: StudioGroup[] = ["published", "processing", "failed", "takenDown", "draft"];

export const STUDIO_GROUP_LABEL: Record<StudioGroup, string> = {
  published: "已发布",
  processing: "转码中",
  failed: "转码失败 / 未通过",
  takenDown: "已下架",
  draft: "草稿",
};

/** 分组顺序固定：已下架优先于其他状态，避免被下架的稿件混进「已发布」 */
export function studioGroupOf(video: Pick<StudioVideo, "status" | "isHidden" | "job">): StudioGroup {
  if (video.isHidden) return "takenDown";
  if (video.status === "processing") return "processing";
  if (video.status === "rejected" || video.status === "failed" || video.job?.status === "failed") {
    return "failed";
  }
  if (video.status === "published") return "published";
  return "draft";
}

export function groupStudioVideos(videos: StudioVideo[]): Array<{ group: StudioGroup; videos: StudioVideo[] }> {
  const buckets = new Map<StudioGroup, StudioVideo[]>();
  for (const video of videos) {
    const group = studioGroupOf(video);
    const bucket = buckets.get(group);
    if (bucket) bucket.push(video);
    else buckets.set(group, [video]);
  }
  // 空分组不渲染，避免新账号看到一排空标题
  return STUDIO_GROUP_ORDER.flatMap((group) => {
    const rows = buckets.get(group);
    return rows && rows.length > 0 ? [{ group, videos: rows }] : [];
  });
}

export type StudioTrendDay = {
  day: string;
  likes: number;
  coins: number;
  favorites: number;
  comments: number;
  total: number;
};

export type StudioVideoDetail = {
  id: string;
  title: string;
  status: string;
  visibility: string;
  isHidden: boolean;
  cover: string | null;
  durationSec: number;
  viewCount: number;
  likeCount: number;
  coinCount: number;
  favoriteCount: number;
  commentCount: number;
  danmakuCount: number;
  createdAt: Date;
  publishedAt: Date | null;
  updatedAt: Date;
  job: StudioJob | null;
};

export type StudioVideoAnalytics = {
  video: StudioVideoDetail;
  rangeDays: 7 | 30;
  /** 按站点时区逐日聚合的真实互动数据；播放趋势缺表，不在这里伪造 */
  trend: StudioTrendDay[];
  interactionRate: number | null;
};

/**
 * 单稿数据。
 *
 * 播放趋势、平均观看时长在当前 schema 下没有数据源：
 * - Video.viewCount 只有累计值，没有按天快照；
 * - WatchHistory 只存续播点（progressSec）和最后更新时间，不能还原累计观看时长。
 * 因此这两个指标只在页面说明缺哪张表，不用其它字段凑数。
 * 互动趋势（点赞 / 投币 / 收藏 / 评论）都带 createdAt，可以按天真实聚合。
 */
export async function getStudioVideoAnalytics(
  userId: string,
  videoId: string,
  rangeDays: 7 | 30,
): Promise<StudioVideoAnalytics | null> {
  const row = await prisma.video.findFirst({
    where: { id: videoId, authorId: userId, isDeleted: false },
    select: STUDIO_LIST_SELECT,
  });
  if (!row) return null;

  const since = startOfShanghaiDay(Date.now() - (rangeDays - 1) * DAY_MS);
  const [likeRows, coinRows, favoriteRows, commentRows] = await Promise.all([
    prisma.$queryRaw<Array<{ day: string; count: number }>>(Prisma.sql`
      SELECT to_char(("createdAt" AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD') AS day,
             count(*)::int AS count
      FROM "VideoLike"
      WHERE "videoId" = ${videoId} AND "createdAt" >= ${since}
      GROUP BY 1
    `),
    // 投币按枚数累加，不按「投过币的人数」计
    prisma.$queryRaw<Array<{ day: string; count: number }>>(Prisma.sql`
      SELECT to_char(("createdAt" AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD') AS day,
             sum("amount")::int AS count
      FROM "Coin"
      WHERE "videoId" = ${videoId} AND "createdAt" >= ${since}
      GROUP BY 1
    `),
    prisma.$queryRaw<Array<{ day: string; count: number }>>(Prisma.sql`
      SELECT to_char(("createdAt" AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD') AS day,
             count(*)::int AS count
      FROM "Favorite"
      WHERE "videoId" = ${videoId} AND "createdAt" >= ${since}
      GROUP BY 1
    `),
    // 已删除评论不计入趋势，与页面上可见的评论数保持一致
    prisma.$queryRaw<Array<{ day: string; count: number }>>(Prisma.sql`
      SELECT to_char(("createdAt" AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD') AS day,
             count(*)::int AS count
      FROM "Comment"
      WHERE "videoId" = ${videoId} AND "deletedAt" IS NULL AND "createdAt" >= ${since}
      GROUP BY 1
    `),
  ]);

  const toMap = (rows: Array<{ day: string; count: number }>) =>
    new Map(rows.map((item) => [item.day, Number(item.count)]));
  const likeMap = toMap(likeRows);
  const coinMap = toMap(coinRows);
  const favoriteMap = toMap(favoriteRows);
  const commentMap = toMap(commentRows);

  const now = Date.now();
  const trend: StudioTrendDay[] = Array.from({ length: rangeDays }, (_, index) => {
    const day = shanghaiDayKey(now - (rangeDays - 1 - index) * DAY_MS);
    const likes = likeMap.get(day) ?? 0;
    const coins = coinMap.get(day) ?? 0;
    const favorites = favoriteMap.get(day) ?? 0;
    const comments = commentMap.get(day) ?? 0;
    return { day, likes, coins, favorites, comments, total: likes + coins + favorites + comments };
  });

  return {
    video: {
      id: row.id,
      title: row.title,
      status: row.status,
      visibility: row.visibility,
      isHidden: row.isHidden,
      cover: await signedThumbUrl(row.coverUrl, row.mediaVersion),
      durationSec: row.durationSec,
      viewCount: row.viewCount,
      likeCount: row.likeCount,
      coinCount: row.coinCount,
      favoriteCount: row.favoriteCount,
      commentCount: row.commentCount,
      danmakuCount: row.danmakuCount,
      createdAt: row.createdAt,
      publishedAt: row.publishedAt,
      updatedAt: row.updatedAt,
      job: row.transcodeJob,
    },
    rangeDays,
    trend,
    interactionRate: interactionRate(row),
  };
}

/**
 * 互动率 =（点赞 + 投币 + 收藏 + 评论）/ 累计播放。
 * 分母为 0 时返回 null，页面显示「—」，不写成 0% 误导作者。
 */
export function interactionRate(video: {
  viewCount: number;
  likeCount: number;
  coinCount: number;
  favoriteCount: number;
  commentCount: number;
}): number | null {
  if (video.viewCount <= 0) return null;
  const interactions = video.likeCount + video.coinCount + video.favoriteCount + video.commentCount;
  return interactions / video.viewCount;
}
