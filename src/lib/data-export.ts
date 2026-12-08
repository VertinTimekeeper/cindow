import type { Prisma } from "@prisma/client";
import { prisma } from "./db";

/**
 * 用户数据导出（JSON 包，流式生成）。
 *
 * 口径来源：docs/legal/privacy.md §8.5、docs/legal/data-compliance.md §8。
 * 字段命名与结构以 docs/data-export-schema.md 为准；改动结构必须同步升版本号。
 *
 * 三条硬约束：
 * 1. 只导出当前账号自己的数据，以及关系另一端用户的公开资料（用户名、显示名）；
 *    不导出任何人的密码哈希、TOTP 密钥、恢复码、会话、邮箱。
 * 2. 分页读取 + 逐块写出，任何一步都不把整表行读进内存。
 * 3. 导出内容不落盘、不缓存：每次请求现场生成，直接写回响应流。
 */

export const EXPORT_SCHEMA = "cindow.data-export";
export const EXPORT_SCHEMA_VERSION = "1.0.0";

/** 每页行数：200 行约几十 KB，兼顾查询次数与单次内存占用 */
const PAGE_SIZE = 200;

/** 估算基线：外层结构、账号资料与固定说明字段 */
const ESTIMATE_BASE_BYTES = 4096;

/** 明确不会出现在导出包里的字段，供导入方和审计方核对 */
export const EXCLUDED_FIELDS = [
  "account.passwordHash",
  "account.totpSecret",
  "account.totpEnabled",
  "account.recoveryCodeHashes",
  "account.mfaFailedAttempts",
  "account.mfaLockedUntil",
  "session.id",
  "session.expiresAt",
  "session.ip",
  "session.userAgent",
  "otherUser.email",
  "otherUser.passwordHash",
  "otherUser.totpSecret",
  "otherUser.recoveryCodeHashes",
  "notification.dedupeKey",
  "mediaSigningKey",
  "authSecret",
] as const;

export type ExportCounts = {
  videos: number;
  comments: number;
  danmaku: number;
  likes: number;
  coins: number;
  favorites: number;
  watchLater: number;
  watchHistory: number;
  notifications: number;
  following: number;
  followers: number;
};

export type ExportEstimate = {
  counts: ExportCounts;
  estimatedBytes: number;
};

/** 单行平均体积估算，只用于下载前的体积提示，不作精确值使用 */
const BYTES_PER_ROW: Record<keyof ExportCounts, number> = {
  videos: 900,
  comments: 420,
  danmaku: 260,
  likes: 160,
  coins: 180,
  favorites: 160,
  watchLater: 160,
  watchHistory: 200,
  notifications: 360,
  following: 180,
  followers: 180,
};

const PROFILE_SELECT = {
  id: true,
  username: true,
  displayName: true,
  email: true,
  avatarUrl: true,
  bio: true,
  role: true,
  createdAt: true,
  updatedAt: true,
  coinBalance: true,
  historyEnabled: true,
  defaultQuality: true,
  autoplayNext: true,
  danmakuEnabled: true,
} satisfies Prisma.UserSelect;

const VIDEO_SELECT = {
  id: true,
  title: true,
  description: true,
  coverUrl: true,
  durationSec: true,
  status: true,
  visibility: true,
  isOriginal: true,
  isHidden: true,
  isDeleted: true,
  deletedAt: true,
  viewCount: true,
  likeCount: true,
  coinCount: true,
  favoriteCount: true,
  commentCount: true,
  danmakuCount: true,
  createdAt: true,
  publishedAt: true,
  updatedAt: true,
  category: { select: { name: true, slug: true } },
  tags: { select: { tag: { select: { name: true, slug: true } } } },
  sources: {
    select: { label: true, width: true, height: true, bitrate: true, filesize: true },
    orderBy: { label: "asc" },
  },
} satisfies Prisma.VideoSelect;

const COMMENT_SELECT = {
  id: true,
  videoId: true,
  parentId: true,
  content: true,
  likeCount: true,
  createdAt: true,
  deletedAt: true,
  video: { select: { id: true, title: true } },
} satisfies Prisma.CommentSelect;

const DANMAKU_SELECT = {
  id: true,
  videoId: true,
  content: true,
  timeSec: true,
  color: true,
  mode: true,
  fontSize: true,
  createdAt: true,
  video: { select: { id: true, title: true } },
} satisfies Prisma.DanmakuSelect;

const VIDEO_REF_SELECT = {
  videoId: true,
  createdAt: true,
  video: { select: { id: true, title: true } },
} satisfies Prisma.VideoLikeSelect;

const COIN_SELECT = {
  videoId: true,
  amount: true,
  createdAt: true,
  video: { select: { id: true, title: true } },
} satisfies Prisma.CoinSelect;

const FAVORITE_SELECT = {
  videoId: true,
  createdAt: true,
  video: { select: { id: true, title: true } },
} satisfies Prisma.FavoriteSelect;

const WATCH_LATER_SELECT = {
  videoId: true,
  createdAt: true,
  video: { select: { id: true, title: true } },
} satisfies Prisma.WatchLaterSelect;

const WATCH_HISTORY_SELECT = {
  videoId: true,
  progressSec: true,
  updatedAt: true,
  video: { select: { id: true, title: true } },
} satisfies Prisma.WatchHistorySelect;

const NOTIFICATION_SELECT = {
  id: true,
  type: true,
  createdAt: true,
  readAt: true,
  videoId: true,
  commentId: true,
  actor: { select: { username: true, displayName: true, isDeleted: true } },
  video: { select: { id: true, title: true } },
} satisfies Prisma.NotificationSelect;

const FOLLOWING_SELECT = {
  followingId: true,
  createdAt: true,
  following: { select: { username: true, displayName: true } },
} satisfies Prisma.FollowSelect;

const FOLLOWER_SELECT = {
  followerId: true,
  createdAt: true,
  follower: { select: { username: true, displayName: true } },
} satisfies Prisma.FollowSelect;

type ProfileRow = Prisma.UserGetPayload<{ select: typeof PROFILE_SELECT }>;
type VideoRow = Prisma.VideoGetPayload<{ select: typeof VIDEO_SELECT }>;
type CommentRow = Prisma.CommentGetPayload<{ select: typeof COMMENT_SELECT }>;
type DanmakuRow = Prisma.DanmakuGetPayload<{ select: typeof DANMAKU_SELECT }>;
type VideoRefRow = Prisma.VideoLikeGetPayload<{ select: typeof VIDEO_REF_SELECT }>;
type CoinRow = Prisma.CoinGetPayload<{ select: typeof COIN_SELECT }>;
type FavoriteRow = Prisma.FavoriteGetPayload<{ select: typeof FAVORITE_SELECT }>;
type WatchLaterRow = Prisma.WatchLaterGetPayload<{ select: typeof WATCH_LATER_SELECT }>;
type WatchHistoryRow = Prisma.WatchHistoryGetPayload<{ select: typeof WATCH_HISTORY_SELECT }>;
type NotificationRow = Prisma.NotificationGetPayload<{ select: typeof NOTIFICATION_SELECT }>;
type FollowingRow = Prisma.FollowGetPayload<{ select: typeof FOLLOWING_SELECT }>;
type FollowerRow = Prisma.FollowGetPayload<{ select: typeof FOLLOWER_SELECT }>;

type Cursor = { at: Date; id: string };

/** 统一分页：按 (时间, id) 升序做 keyset 翻页，避免 skip 随行数变慢 */
async function* paged<T>(
  fetchPage: (cursor: Cursor | null) => Promise<T[]>,
  keyOf: (row: T) => Cursor,
): AsyncGenerator<T[]> {
  let cursor: Cursor | null = null;
  for (;;) {
    const rows = await fetchPage(cursor);
    if (rows.length === 0) return;
    yield rows;
    if (rows.length < PAGE_SIZE) return;
    cursor = keyOf(rows[rows.length - 1]);
  }
}

function afterId(at: Date, id: string) {
  return { OR: [{ createdAt: { gt: at } }, { createdAt: at, id: { gt: id } }] };
}

function afterVideoId(at: Date, videoId: string) {
  return { OR: [{ createdAt: { gt: at } }, { createdAt: at, videoId: { gt: videoId } }] };
}

function afterFollowingId(at: Date, followingId: string) {
  return { OR: [{ createdAt: { gt: at } }, { createdAt: at, followingId: { gt: followingId } }] };
}

function afterFollowerId(at: Date, followerId: string) {
  return { OR: [{ createdAt: { gt: at } }, { createdAt: at, followerId: { gt: followerId } }] };
}

function json(value: unknown): string {
  return JSON.stringify(value);
}

async function* jsonArray<T>(batches: AsyncGenerator<T[]>, map: (row: T) => unknown): AsyncGenerator<string> {
  yield "[";
  let first = true;
  for await (const batch of batches) {
    for (const row of batch) {
      if (!first) yield ",";
      first = false;
      yield json(map(row));
    }
  }
  yield "]";
}

export async function countExport(userId: string): Promise<ExportCounts> {
  const [
    videos,
    comments,
    danmaku,
    likes,
    coins,
    favorites,
    watchLater,
    watchHistory,
    notifications,
    following,
    followers,
  ] = await Promise.all([
    prisma.video.count({ where: { authorId: userId } }),
    prisma.comment.count({ where: { userId } }),
    prisma.danmaku.count({ where: { userId } }),
    prisma.videoLike.count({ where: { userId } }),
    prisma.coin.count({ where: { userId } }),
    prisma.favorite.count({ where: { userId } }),
    prisma.watchLater.count({ where: { userId } }),
    prisma.watchHistory.count({ where: { userId } }),
    prisma.notification.count({ where: { recipientId: userId } }),
    prisma.follow.count({ where: { followerId: userId } }),
    prisma.follow.count({ where: { followingId: userId } }),
  ]);

  return {
    videos,
    comments,
    danmaku,
    likes,
    coins,
    favorites,
    watchLater,
    watchHistory,
    notifications,
    following,
    followers,
  };
}

/** 下载前的体积提示：只做 count，不读行 */
export async function estimateExport(userId: string): Promise<ExportEstimate> {
  const counts = await countExport(userId);
  let estimatedBytes = ESTIMATE_BASE_BYTES;
  for (const key of Object.keys(counts) as Array<keyof ExportCounts>) {
    estimatedBytes += counts[key] * BYTES_PER_ROW[key];
  }
  return { counts, estimatedBytes };
}

/** 导出文件名：只用 ASCII 安全字符，避免 Content-Disposition 乱码 */
export function exportFilename(username: string, now = new Date()): string {
  const safe = username.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 40) || "user";
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `cindow-export-${safe}-${stamp}.json`;
}

function mapAccount(row: ProfileRow) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    email: row.email,
    avatarUrl: row.avatarUrl,
    bio: row.bio,
    role: row.role,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    coinBalance: row.coinBalance,
    preferences: {
      historyEnabled: row.historyEnabled,
      defaultQuality: row.defaultQuality,
      autoplayNext: row.autoplayNext,
      danmakuEnabled: row.danmakuEnabled,
    },
  };
}

function mapVideo(row: VideoRow) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    coverUrl: row.coverUrl,
    durationSec: row.durationSec,
    status: row.status,
    visibility: row.visibility,
    isOriginal: row.isOriginal,
    isHidden: row.isHidden,
    isDeleted: row.isDeleted,
    deletedAt: row.deletedAt,
    category: row.category,
    tags: row.tags.map((item) => item.tag),
    sources: row.sources,
    counts: {
      view: row.viewCount,
      like: row.likeCount,
      coin: row.coinCount,
      favorite: row.favoriteCount,
      comment: row.commentCount,
      danmaku: row.danmakuCount,
    },
    createdAt: row.createdAt,
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt,
  };
}

function mapComment(row: CommentRow) {
  return {
    id: row.id,
    videoId: row.videoId,
    videoTitle: row.video.title,
    parentId: row.parentId,
    content: row.content,
    likeCount: row.likeCount,
    createdAt: row.createdAt,
    deletedAt: row.deletedAt,
  };
}

function mapDanmaku(row: DanmakuRow) {
  return {
    id: row.id,
    videoId: row.videoId,
    videoTitle: row.video.title,
    content: row.content,
    timeSec: row.timeSec,
    color: row.color,
    mode: row.mode,
    fontSize: row.fontSize,
    createdAt: row.createdAt,
  };
}

function mapVideoRef(row: VideoRefRow) {
  return {
    videoId: row.videoId,
    videoTitle: row.video.title,
    createdAt: row.createdAt,
  };
}

function mapCoin(row: CoinRow) {
  return {
    videoId: row.videoId,
    videoTitle: row.video.title,
    amount: row.amount,
    createdAt: row.createdAt,
  };
}

function mapFavorite(row: FavoriteRow) {
  return {
    videoId: row.videoId,
    videoTitle: row.video.title,
    createdAt: row.createdAt,
  };
}

function mapWatchLater(row: WatchLaterRow) {
  return {
    videoId: row.videoId,
    videoTitle: row.video.title,
    createdAt: row.createdAt,
  };
}

function mapWatchHistory(row: WatchHistoryRow) {
  return {
    videoId: row.videoId,
    videoTitle: row.video.title,
    progressSec: row.progressSec,
    updatedAt: row.updatedAt,
  };
}

function mapNotification(row: NotificationRow) {
  return {
    id: row.id,
    type: row.type,
    createdAt: row.createdAt,
    readAt: row.readAt,
    actor: {
      username: row.actor.username,
      displayName: row.actor.displayName,
      isDeleted: row.actor.isDeleted,
    },
    videoId: row.videoId,
    videoTitle: row.video?.title ?? null,
    commentId: row.commentId,
  };
}

function mapFollowing(row: FollowingRow) {
  return {
    username: row.following.username,
    displayName: row.following.displayName,
    createdAt: row.createdAt,
  };
}

function mapFollower(row: FollowerRow) {
  return {
    username: row.follower.username,
    displayName: row.follower.displayName,
    createdAt: row.createdAt,
  };
}

function videoBatches(userId: string) {
  return paged(
    (cursor) =>
      prisma.video.findMany({
        where: {
          authorId: userId,
          ...(cursor ? afterId(cursor.at, cursor.id) : {}),
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: PAGE_SIZE,
        select: VIDEO_SELECT,
      }),
    (row) => ({ at: row.createdAt, id: row.id }),
  );
}

function commentBatches(userId: string) {
  return paged(
    (cursor) =>
      prisma.comment.findMany({
        where: {
          userId,
          ...(cursor ? afterId(cursor.at, cursor.id) : {}),
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: PAGE_SIZE,
        select: COMMENT_SELECT,
      }),
    (row) => ({ at: row.createdAt, id: row.id }),
  );
}

function danmakuBatches(userId: string) {
  return paged(
    (cursor) =>
      prisma.danmaku.findMany({
        where: {
          userId,
          ...(cursor ? afterId(cursor.at, cursor.id) : {}),
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: PAGE_SIZE,
        select: DANMAKU_SELECT,
      }),
    (row) => ({ at: row.createdAt, id: row.id }),
  );
}

function likeBatches(userId: string) {
  return paged(
    (cursor) =>
      prisma.videoLike.findMany({
        where: {
          userId,
          ...(cursor ? afterVideoId(cursor.at, cursor.id) : {}),
        },
        orderBy: [{ createdAt: "asc" }, { videoId: "asc" }],
        take: PAGE_SIZE,
        select: VIDEO_REF_SELECT,
      }),
    (row) => ({ at: row.createdAt, id: row.videoId }),
  );
}

function coinBatches(userId: string) {
  return paged(
    (cursor) =>
      prisma.coin.findMany({
        where: {
          userId,
          ...(cursor ? afterVideoId(cursor.at, cursor.id) : {}),
        },
        orderBy: [{ createdAt: "asc" }, { videoId: "asc" }],
        take: PAGE_SIZE,
        select: COIN_SELECT,
      }),
    (row) => ({ at: row.createdAt, id: row.videoId }),
  );
}

function favoriteBatches(userId: string) {
  return paged(
    (cursor) =>
      prisma.favorite.findMany({
        where: {
          userId,
          ...(cursor ? afterVideoId(cursor.at, cursor.id) : {}),
        },
        orderBy: [{ createdAt: "asc" }, { videoId: "asc" }],
        take: PAGE_SIZE,
        select: FAVORITE_SELECT,
      }),
    (row) => ({ at: row.createdAt, id: row.videoId }),
  );
}

function watchLaterBatches(userId: string) {
  return paged(
    (cursor) =>
      prisma.watchLater.findMany({
        where: {
          userId,
          ...(cursor ? afterVideoId(cursor.at, cursor.id) : {}),
        },
        orderBy: [{ createdAt: "asc" }, { videoId: "asc" }],
        take: PAGE_SIZE,
        select: WATCH_LATER_SELECT,
      }),
    (row) => ({ at: row.createdAt, id: row.videoId }),
  );
}

function watchHistoryBatches(userId: string) {
  return paged(
    (cursor) =>
      prisma.watchHistory.findMany({
        where: {
          userId,
          ...(cursor
            ? {
                OR: [
                  { updatedAt: { gt: cursor.at } },
                  { updatedAt: cursor.at, videoId: { gt: cursor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ updatedAt: "asc" }, { videoId: "asc" }],
        take: PAGE_SIZE,
        select: WATCH_HISTORY_SELECT,
      }),
    (row) => ({ at: row.updatedAt, id: row.videoId }),
  );
}

function notificationBatches(userId: string) {
  return paged(
    (cursor) =>
      prisma.notification.findMany({
        where: {
          recipientId: userId,
          ...(cursor ? afterId(cursor.at, cursor.id) : {}),
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: PAGE_SIZE,
        select: NOTIFICATION_SELECT,
      }),
    (row) => ({ at: row.createdAt, id: row.id }),
  );
}

function followingBatches(userId: string) {
  return paged(
    (cursor) =>
      prisma.follow.findMany({
        where: {
          followerId: userId,
          ...(cursor ? afterFollowingId(cursor.at, cursor.id) : {}),
        },
        orderBy: [{ createdAt: "asc" }, { followingId: "asc" }],
        take: PAGE_SIZE,
        select: FOLLOWING_SELECT,
      }),
    (row) => ({ at: row.createdAt, id: row.followingId }),
  );
}

function followerBatches(userId: string) {
  return paged(
    (cursor) =>
      prisma.follow.findMany({
        where: {
          followingId: userId,
          ...(cursor ? afterFollowerId(cursor.at, cursor.id) : {}),
        },
        orderBy: [{ createdAt: "asc" }, { followerId: "asc" }],
        take: PAGE_SIZE,
        select: FOLLOWER_SELECT,
      }),
    (row) => ({ at: row.createdAt, id: row.followerId }),
  );
}

/**
 * 生成导出 JSON 的文本块序列。调用方逐块写进响应流即可。
 * 顶层顺序固定，所有数组即使为空也会出现，便于导入方按固定结构解析。
 */
export async function* generateExport(userId: string): AsyncGenerator<string> {
  const account = await prisma.user.findFirst({
    where: { id: userId, isDeleted: false },
    select: PROFILE_SELECT,
  });
  if (!account) throw new Error("account_not_found");

  const counts = await countExport(userId);
  const generatedAt = new Date().toISOString();

  yield `{"schema":${json(EXPORT_SCHEMA)}`;
  yield `,"schemaVersion":${json(EXPORT_SCHEMA_VERSION)}`;
  yield `,"generatedAt":${json(generatedAt)}`;
  yield `,"account":${json(mapAccount(account))}`;
  yield `,"counts":${json(counts)}`;
  yield `,"excludedFields":${json(EXCLUDED_FIELDS)}`;

  yield `,"videos":`;
  yield* jsonArray(videoBatches(userId), mapVideo);
  yield `,"comments":`;
  yield* jsonArray(commentBatches(userId), mapComment);
  yield `,"danmaku":`;
  yield* jsonArray(danmakuBatches(userId), mapDanmaku);
  yield `,"likes":`;
  yield* jsonArray(likeBatches(userId), mapVideoRef);
  yield `,"coins":`;
  yield* jsonArray(coinBatches(userId), mapCoin);
  yield `,"favorites":`;
  yield* jsonArray(favoriteBatches(userId), mapFavorite);
  yield `,"watchLater":`;
  yield* jsonArray(watchLaterBatches(userId), mapWatchLater);
  yield `,"watchHistory":`;
  yield* jsonArray(watchHistoryBatches(userId), mapWatchHistory);
  yield `,"notifications":`;
  yield* jsonArray(notificationBatches(userId), mapNotification);
  yield `,"following":`;
  yield* jsonArray(followingBatches(userId), mapFollowing);
  yield `,"followers":`;
  yield* jsonArray(followerBatches(userId), mapFollower);

  yield "}";
}
