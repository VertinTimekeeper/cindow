import type { Prisma } from "@prisma/client";
import { signedThumbUrl, trySignMediaUrl } from "./media-sign";

/**
 * 个人域（关注、资料、收藏、历史、稍后再看）共用的查询口径。
 * 列表项形状与首页 feed 保持一致，前端可以直接复用 VideoCard。
 */
export const VIDEO_CARD_SELECT = {
  id: true,
  title: true,
  coverUrl: true,
  durationSec: true,
  viewCount: true,
  publishedAt: true,
  // 签名需要，随卡片一起取回；不逐张回查 mediaVersionForPath（否则一页 N 条就是 N 次查询）
  mediaVersion: true,
  author: { select: { username: true, displayName: true, avatarUrl: true } },
} satisfies Prisma.VideoSelect;

export type VideoCard = Prisma.VideoGetPayload<{ select: typeof VIDEO_CARD_SELECT }>;

/**
 * 列表只允许出现「已发布、未被管理员下架、未被软删、作者未注销」的视频。
 * 收藏/历史/稍后再看是个人数据，但仍按这条过滤：视频失效后行保留，只是不再展示。
 */
export const VISIBLE_VIDEO: Prisma.VideoWhereInput = {
  status: "published",
  isHidden: false,
  isDeleted: false,
  author: { isDeleted: false },
};

/**
 * 在通用可见性上叠加 private 的查看者判断：private 仅作者与管理员可见。
 * 收藏、历史、稍后再看、评论、点赞、投币、弹幕、播放进度统一走这一口径，
 * 避免某个接口漏掉 visibility 后靠 id 猜出私有稿件的存在。
 */
export function visibleVideoWhere(viewer: { id: string; role: string }): Prisma.VideoWhereInput {
  if (viewer.role === "ADMIN") return { ...VISIBLE_VIDEO };
  return {
    ...VISIBLE_VIDEO,
    OR: [{ visibility: { not: "private" } }, { authorId: viewer.id }],
  };
}

/** 已取回 video 行时的同一判断；非 private 一律可见 */
export function isVideoVisibleTo(
  video: { visibility: string; authorId: string },
  viewer: { id: string; role: string },
): boolean {
  return video.visibility !== "private" || video.authorId === viewer.id || viewer.role === "ADMIN";
}

/** 列表封面统一换签名后的 thumb 地址（媒体路由强制校验签名，版本号直接用查询带回的 Video.media_version） */
export async function toVideoCard(video: VideoCard) {
  const { mediaVersion, ...card } = video;
  return { ...card, coverUrl: await signedThumbUrl(video.coverUrl, mediaVersion) };
}

/** 头像同样走 /media，返回前需签名；未配置密钥时退回原值，避免把界面打空 */
export function signedAvatarUrl(avatarUrl: string | null): string | null {
  return avatarUrl ? (trySignMediaUrl(avatarUrl) ?? avatarUrl) : null;
}

type ActionCursor = { t: string; id: string };

/**
 * 个人库按「用户动作时间」排序，游标仍沿用仓库口径：base64url(JSON{t,id})，
 * 同时带时间与 id，避免同一秒内多条记录翻页时漏行或重复。
 */
export function encodeActionCursor(at: Date, id: string): string {
  return Buffer.from(JSON.stringify({ t: at.toISOString(), id } satisfies ActionCursor)).toString("base64url");
}

export function decodeActionCursor(raw: string | null | undefined): { t: Date; id: string } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<ActionCursor>;
    if (typeof parsed.id !== "string" || !parsed.id) return null;
    if (typeof parsed.t !== "string") return null;
    const t = new Date(parsed.t);
    if (Number.isNaN(t.getTime())) return null;
    return { t, id: parsed.id };
  } catch {
    return null;
  }
}

/** 统一的每页条数：默认 20，上限 50 */
export function pageLimit(raw: string | null): number {
  // 注意 Number(null) === 0，不先判空会把「没传 limit」压成 1 条
  if (raw === null || raw.trim() === "") return 20;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 20;
  return Math.min(Math.max(Math.floor(n), 1), 50);
}
