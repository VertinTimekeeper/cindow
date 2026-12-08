import { prisma } from "./db";

/**
 * 评论列表与删除。
 *
 * 删除规则（docs/legal/terms.md、docs/notes-gemini-answer-seventythree.md 已裁决）：
 * - 只有作者本人或管理员能删，两种入口在路由层分开：/api/comments/[id]（仅作者）
 *   与 /api/admin/comments/[id]（仅管理员）。
 * - 没有子回复：直接硬删该行，同步把 Video.commentCount 减 1。
 * - 有子回复：保留 tombstone 行（deletedAt + 内容改写为占位文案 + 记录删的人），
 *   子回复原样保留；列表里渲染成「该评论已删除」，不让别人的回复变成孤儿。
 */

export const COMMENT_TOMBSTONE_TEXT = "该评论已删除";

/** 回复首屏带出的条数；其余由「查看更多回复」按游标继续取 */
export const COMMENT_REPLY_PAGE_SIZE = 5;

/** 频控：同一用户在同一视频下 5 秒内最多 1 条、10 分钟内最多 20 条 */
export const COMMENT_MIN_INTERVAL_MS = 5_000;
export const COMMENT_RATE_WINDOW_MS = 10 * 60_000;
export const COMMENT_MAX_PER_WINDOW = 20;

const DELETED_AUTHOR = { username: "", displayName: "已删除", avatarUrl: null } as const;

const USER_SELECT = { username: true, displayName: true, avatarUrl: true } as const;

export type CommentReplyNode = {
  id: string;
  content: string;
  createdAt: Date;
  isDeleted: boolean;
  deletedAt: Date | null;
  deletedByRole: string | null;
  user: { username: string; displayName: string; avatarUrl: string | null };
};

export type CommentNode = CommentReplyNode & {
  replies: CommentReplyNode[];
  /** 该根评论下还有未带出的可见回复 */
  replyHasMore: boolean;
  /** 继续取回复的游标；没有回复时为 null */
  replyCursor: string | null;
};

export type CommentReplyCursor = { t: Date; id: string };

/** 游标是 base64url(JSON{t,id})，与仓库其它列表同一口径 */
function encodeReplyCursor(cursor: CommentReplyCursor): string {
  return Buffer.from(JSON.stringify({ t: cursor.t.toISOString(), id: cursor.id })).toString("base64url");
}

/** 非法或过期的游标一律当作「从头开始」，不整条报错 */
export function decodeReplyCursor(raw: string | null | undefined): CommentReplyCursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      t?: unknown;
      id?: unknown;
    };
    if (typeof parsed.id !== "string" || typeof parsed.t !== "string") return null;
    const t = new Date(parsed.t);
    if (Number.isNaN(t.getTime())) return null;
    return { t, id: parsed.id };
  } catch {
    return null;
  }
}

type CommentRow = {
  id: string;
  content: string;
  createdAt: Date;
  deletedAt: Date | null;
  deletedByRole: string | null;
  user: { username: string; displayName: string; avatarUrl: string | null };
};

/** 统一出参：软删行不返回原文，也不返回原作者的显示名 */
function toNode(row: CommentRow): CommentReplyNode {
  const deleted = row.deletedAt !== null;
  return {
    id: row.id,
    content: deleted ? COMMENT_TOMBSTONE_TEXT : row.content,
    createdAt: row.createdAt,
    isDeleted: deleted,
    deletedAt: row.deletedAt,
    deletedByRole: row.deletedByRole,
    user: deleted ? { ...DELETED_AUTHOR } : row.user,
  };
}

/**
 * 视频的评论列表：根评论按 (createdAt, id) 倒序，回复按正序。
 * 根评论被软删但仍有可见回复时输出 tombstone；软删的叶子回复不出现。
 * 回复只带首屏一页（COMMENT_REPLY_PAGE_SIZE），更深的链路交给 listCommentReplies 分页，
 * 避免把一条热门根评论下的全部回复一次性拉出来。
 */
export async function listVideoComments(videoId: string, take = 50): Promise<CommentNode[]> {
  const rows = await prisma.comment.findMany({
    where: { videoId, parentId: null },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
    include: {
      user: { select: USER_SELECT },
      replies: {
        // 软删的回复本来就不可见，下推到 where 才不会占用分页额度
        where: { deletedAt: null },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: COMMENT_REPLY_PAGE_SIZE + 1,
        include: { user: { select: USER_SELECT } },
      },
    },
  });

  return rows.flatMap((row) => {
    const replyHasMore = row.replies.length > COMMENT_REPLY_PAGE_SIZE;
    const page = replyHasMore ? row.replies.slice(0, COMMENT_REPLY_PAGE_SIZE) : row.replies;
    const replies = page.map(toNode);
    // 根评论已删且没有可见回复时整条不展示（内容与回复都没有了）
    if (row.deletedAt !== null && replies.length === 0) return [];
    const last = page[page.length - 1];
    return [
      {
        ...toNode(row),
        replies,
        replyHasMore,
        replyCursor: last ? encodeReplyCursor({ t: last.createdAt, id: last.id }) : null,
      },
    ];
  });
}

/**
 * 某条根评论下的回复分页：按 (createdAt, id) 正序，游标只取其后增量。
 * 根评论必须属于该视频；根评论已软删也允许翻页（占位下仍保留历史回复）。
 * 返回 null 表示根评论不存在或不属于该视频。
 */
export async function listCommentReplies(opts: {
  videoId: string;
  parentId: string;
  cursor: CommentReplyCursor | null;
}): Promise<{ items: CommentReplyNode[]; nextCursor: string | null } | null> {
  const parent = await prisma.comment.findFirst({
    where: { id: opts.parentId, videoId: opts.videoId, parentId: null },
    select: { id: true },
  });
  if (!parent) return null;

  const limit = COMMENT_REPLY_PAGE_SIZE;
  const { cursor } = opts;

  const rows = await prisma.comment.findMany({
    where: {
      videoId: opts.videoId,
      parentId: opts.parentId,
      deletedAt: null,
      // 复合游标用 where 表达，不依赖 (createdAt, id) 上的唯一约束
      ...(cursor
        ? {
            OR: [
              { createdAt: { gt: cursor.t } },
              { createdAt: cursor.t, id: { gt: cursor.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    include: { user: { select: USER_SELECT } },
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];

  return {
    items: page.map(toNode),
    nextCursor: hasMore && last ? encodeReplyCursor({ t: last.createdAt, id: last.id }) : null,
  };
}

export type DeleteCommentOutcome =
  | { status: "deleted"; mode: "hard" | "tombstone"; videoId: string }
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "already_deleted"; videoId: string };

/**
 * 删除评论。via=self 只允许作者本人；via=admin 只允许 ADMIN。
 * 用条件写（deleteMany / updateMany where deletedAt=null）而不是先查后写，
 * 并发重复删除时只有一条能成功，计数也只减一次。
 */
export async function deleteComment(opts: {
  commentId: string;
  actorId: string;
  actorRole: string;
  via: "self" | "admin";
}): Promise<DeleteCommentOutcome> {
  if (opts.via === "admin" && opts.actorRole !== "ADMIN") return { status: "forbidden" };

  return prisma.$transaction(async (tx) => {
    const comment = await tx.comment.findUnique({
      where: { id: opts.commentId },
      select: { id: true, videoId: true, userId: true, deletedAt: true },
    });
    if (!comment) return { status: "not_found" };
    if (opts.via === "self" && comment.userId !== opts.actorId) return { status: "forbidden" };
    if (comment.deletedAt !== null) return { status: "already_deleted", videoId: comment.videoId };

    const role = opts.via === "admin" ? "ADMIN" : "SELF";

    // 硬删与「是否有回复」放进同一条 DELETE（Prisma 的 replies.none → NOT EXISTS），
    // 避免先 count 再删的窗口里新增回复被 ON DELETE CASCADE 一起带走。
    // 删不到时只有两种可能：已有回复，或已被并发删除；前者回退为墓碑。
    const removed = await tx.comment.deleteMany({
      where: { id: comment.id, deletedAt: null, replies: { none: {} } },
    });

    let mode: "hard" | "tombstone";
    if (removed.count > 0) {
      mode = "hard";
    } else {
      const updated = await tx.comment.updateMany({
        where: { id: comment.id, deletedAt: null },
        data: {
          content: COMMENT_TOMBSTONE_TEXT,
          deletedAt: new Date(),
          deletedBy: opts.actorId,
          deletedByRole: role,
        },
      });
      if (updated.count === 0) return { status: "already_deleted", videoId: comment.videoId };
      mode = "tombstone";
    }

    // 计数可能因历史脏数据偏小，条件更新保证不会减成负数
    await tx.video.updateMany({
      where: { id: comment.videoId, commentCount: { gt: 0 } },
      data: { commentCount: { decrement: 1 } },
    });

    return {
      status: "deleted" as const,
      mode,
      videoId: comment.videoId,
    };
  });
}
