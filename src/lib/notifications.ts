import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { logger } from "./log";
import { signedAvatarUrl } from "./personal";

/**
 * 站内通知：写入、去重与读取口径。
 *
 * 只做三种事件：LIKE（被点赞）、COMMENT（被评论/被回复）、FOLLOW（被关注）。
 * 通用约束：
 * - 自己对自己操作不产生通知（dispatch 入口直接返回）。
 * - 同一触发者、同一类型、同一对象在 NOTIFICATION_DEDUPE_WINDOW_MS 窗口内只落一行：
 *   对象粒度是「视频」或「用户」，不细到单条评论——同一个 5 分钟内同一个人对同一条
 *   视频的多次评论只通知一次。去重键里带「时间桶」，配合库上的唯一索引，
 *   并发重复提交也只会写入一次。
 * - 写入失败不拖垮主操作：调用方统一用 notifySafely，失败只记日志。
 */

export const NOTIFICATION_TYPES = ["LIKE", "COMMENT", "FOLLOW"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** 去重窗口：5 分钟。窗口边界按时间桶对齐，极端情况下可能多出一条，属于可接受误差 */
export const NOTIFICATION_DEDUPE_WINDOW_MS = 5 * 60 * 1000;

/** 列表里评论摘要的最大长度，避免把整段评论塞进通知行 */
const COMMENT_SNIPPET_MAX = 80;

export type NotificationInput = {
  recipientId: string;
  actorId: string;
  type: NotificationType;
  videoId?: string | null;
  commentId?: string | null;
};

/** 去重键：type:recipient:actor:object:时间桶 */
export function buildNotificationDedupeKey(input: NotificationInput, now = Date.now()): string {
  const bucket = Math.floor(now / NOTIFICATION_DEDUPE_WINDOW_MS);
  // 对象粒度只到「视频 / 用户」，刻意不带 commentId：
  // 带上它每条评论都会生成新 key，「5 分钟内同一条视频同一个人重复评论只通知一次」就失效了。
  const object = input.videoId ? `video:${input.videoId}` : "user";
  return [input.type, input.recipientId, input.actorId, object, bucket].join(":");
}

/**
 * 写一条通知。返回是否真的新增（窗口内重复返回 false）。
 * 自己给自己操作直接忽略，不写库。
 */
export async function dispatchNotification(input: NotificationInput): Promise<boolean> {
  if (input.recipientId === input.actorId) return false;

  const created = await prisma.notification.createMany({
    data: [
      {
        recipientId: input.recipientId,
        actorId: input.actorId,
        type: input.type,
        videoId: input.videoId ?? null,
        commentId: input.commentId ?? null,
        dedupeKey: buildNotificationDedupeKey(input),
      },
    ],
    skipDuplicates: true,
  });
  return created.count > 0;
}

/**
 * 通知写入的安全入口：吞掉异常并记日志。
 * 点赞/评论/关注的主流程在通知失败时必须照常成功。
 */
export async function notifySafely(input: NotificationInput): Promise<void> {
  try {
    await dispatchNotification(input);
  } catch (error) {
    logger.error("notification.dispatch.failed", {
      type: input.type,
      recipientId: input.recipientId,
      actorId: input.actorId,
      videoId: input.videoId ?? null,
      commentId: input.commentId ?? null,
      error,
    });
  }
}

/** 未读数：只数自己的、未读的 */
export async function countUnreadNotifications(recipientId: string): Promise<number> {
  return prisma.notification.count({ where: { recipientId, readAt: null } });
}

/** 单条标已读；不是自己的通知返回 false（接口层转 404，不泄露存在性） */
export async function markNotificationRead(recipientId: string, id: string): Promise<boolean> {
  const updated = await prisma.notification.updateMany({
    where: { id, recipientId, readAt: null },
    data: { readAt: new Date() },
  });
  if (updated.count > 0) return true;

  // 已读过的自己通知也视为成功，重复点击是幂等的
  const existing = await prisma.notification.findFirst({
    where: { id, recipientId },
    select: { id: true },
  });
  return Boolean(existing);
}

/** 全部标已读；返回本次真正更新的条数 */
export async function markAllNotificationsRead(recipientId: string): Promise<number> {
  const updated = await prisma.notification.updateMany({
    where: { recipientId, readAt: null },
    data: { readAt: new Date() },
  });
  return updated.count;
}

export type NotificationActor = {
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isDeleted: boolean;
};

export type NotificationItem = {
  id: string;
  type: NotificationType;
  createdAt: Date;
  readAt: Date | null;
  actor: NotificationActor;
  video: { id: string; title: string } | null;
  comment: { id: string; snippet: string; isReply: boolean } | null;
  /** 关联对象仍可访问时为跳转地址，否则为 null（前端渲染成不可点的 tombstone 行） */
  href: string | null;
  targetAvailable: boolean;
};

const NOTIFICATION_SELECT = {
  id: true,
  type: true,
  createdAt: true,
  readAt: true,
  actor: {
    select: { username: true, displayName: true, avatarUrl: true, isDeleted: true },
  },
  video: {
    select: { id: true, title: true, status: true, isHidden: true, isDeleted: true },
  },
  comment: {
    select: { id: true, content: true, deletedAt: true, parentId: true },
  },
} satisfies Prisma.NotificationSelect;

type NotificationRow = Prisma.NotificationGetPayload<{ select: typeof NOTIFICATION_SELECT }>;

function isVisibleVideo(video: NotificationRow["video"]): boolean {
  if (!video) return false;
  return video.status === "published" && !video.isHidden && !video.isDeleted;
}

function toItem(row: NotificationRow): NotificationItem {
  const actorDeleted = row.actor.isDeleted;
  const videoAvailable = isVisibleVideo(row.video);
  const commentAvailable = Boolean(row.comment && row.comment.deletedAt === null);
  const snippet = row.comment
    ? row.comment.deletedAt
      ? ""
      : row.comment.content.slice(0, COMMENT_SNIPPET_MAX)
    : null;

  let href: string | null = null;
  let targetAvailable = true;

  if (row.type === "FOLLOW") {
    // 触发者已注销时个人主页不再可访问，通知保留但不可跳转
    targetAvailable = !actorDeleted;
    href = targetAvailable ? `/u/${row.actor.username}` : null;
  } else {
    // 视频或评论任一失效都视为目标不可用：通知保留、不可点，由前端显示「内容已删除」
    targetAvailable = videoAvailable && (row.type !== "COMMENT" || commentAvailable);
    href = targetAvailable && row.video ? `/watch/${row.video.id}` : null;
  }

  return {
    id: row.id,
    type: row.type as NotificationType,
    createdAt: row.createdAt,
    readAt: row.readAt,
    actor: {
      username: row.actor.username,
      displayName: row.actor.isDeleted ? "已注销用户" : row.actor.displayName,
      avatarUrl: actorDeleted ? null : signedAvatarUrl(row.actor.avatarUrl),
      isDeleted: actorDeleted,
    },
    video: row.video ? { id: row.video.id, title: row.video.title } : null,
    comment:
      row.comment && snippet !== null
        ? { id: row.comment.id, snippet, isReply: row.comment.parentId !== null }
        : null,
    href,
    targetAvailable,
  };
}

export type NotificationCursor = { t: Date; id: string };

/**
 * 列表：按 (createdAt DESC, id DESC) 游标分页。
 * 游标格式与个人库一致（base64url 的 {t,id}），由调用方负责编解码。
 */
export async function listNotifications(opts: {
  recipientId: string;
  limit: number;
  cursor: NotificationCursor | null;
}): Promise<{ items: NotificationItem[]; nextCursor: NotificationCursor | null }> {
  const rows = await prisma.notification.findMany({
    where: { recipientId: opts.recipientId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: opts.limit + 1,
    ...(opts.cursor
      ? {
          cursor: { createdAt_id: { createdAt: opts.cursor.t, id: opts.cursor.id } },
          skip: 1,
        }
      : {}),
    select: NOTIFICATION_SELECT,
  });

  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  const last = page[page.length - 1];

  return {
    items: page.map(toItem),
    nextCursor: hasMore && last ? { t: last.createdAt, id: last.id } : null,
  };
}
