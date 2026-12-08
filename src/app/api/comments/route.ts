import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import {
  COMMENT_MAX_PER_WINDOW,
  COMMENT_MIN_INTERVAL_MS,
  COMMENT_RATE_WINDOW_MS,
  decodeReplyCursor,
  listCommentReplies,
  listVideoComments,
} from "@/lib/comments";
import { notifySafely } from "@/lib/notifications";
import { isVideoVisibleTo } from "@/lib/personal";
import { withRouteLog } from "@/lib/route-log";

const USER_SELECT = { username: true, displayName: true, avatarUrl: true } as const;

/** 评论只允许挂在已发布且未被隐藏/软删的视频上 */
async function findCommentableVideo(videoId: string) {
  return prisma.video.findFirst({
    where: { id: videoId, status: "published", isHidden: false, isDeleted: false },
    select: { id: true, authorId: true, visibility: true },
  });
}

/** 这批评论里当前用户能删的 id（软删的不能再删），前端据此决定是否展示删除入口 */
async function deletableIds(
  userId: string,
  rows: Array<{ id: string; isDeleted: boolean }>,
): Promise<Set<string>> {
  const candidates = rows.filter((row) => !row.isDeleted).map((row) => row.id);
  if (candidates.length === 0) return new Set();
  const own = await prisma.comment.findMany({
    where: { id: { in: candidates }, userId, deletedAt: null },
    select: { id: true },
  });
  return new Set(own.map((row) => row.id));
}

async function handleGET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return apiError(401, "UNAUTHORIZED", "请先登录");

  const { searchParams } = new URL(req.url);
  const videoId = searchParams.get("videoId");
  if (!videoId) return apiError(400, "INVALID_INPUT", "缺少 videoId");

  const video = await findCommentableVideo(videoId);
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  if (!isVideoVisibleTo(video, user)) return apiError(404, "NOT_FOUND", "视频不存在");

  // 带 parentId 即为「查看更多回复」：只返回该根评论下的一段回复，不带根列表
  const parentId = searchParams.get("parentId");
  if (parentId) {
    const page = await listCommentReplies({
      videoId,
      parentId,
      cursor: decodeReplyCursor(searchParams.get("cursor")),
    });
    if (!page) return apiError(404, "NOT_FOUND", "被回复的评论不存在");

    const deletable = await deletableIds(user.id, page.items);
    return ok({
      items: page.items.map((item) => ({ ...item, canDelete: deletable.has(item.id) })),
      nextCursor: page.nextCursor,
    });
  }

  // 根评论倒序、回复正序且每根只带首屏一页；被删的根评论若有可见回复会以 tombstone 占位返回，
  // 不会让子回复变成孤儿。软删的叶子回复不进列表。
  const items = await listVideoComments(videoId);
  const deletable = await deletableIds(user.id, [...items, ...items.flatMap((item) => item.replies)]);

  return ok({
    items: items.map((item) => ({
      ...item,
      canDelete: deletable.has(item.id),
      replies: item.replies.map((reply) => ({ ...reply, canDelete: deletable.has(reply.id) })),
    })),
  });
}

async function handlePOST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return apiError(401, "UNAUTHORIZED", "登录后才能评论");

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const videoId = str(body.videoId, 40);
  const content = str(body.content, 500);
  const parentId = body.parentId ? str(body.parentId, 40) : null;

  if (!videoId) return apiError(400, "INVALID_INPUT", "缺少 videoId");
  if (!content) return apiError(400, "INVALID_INPUT", "评论内容不能为空");

  const video = await findCommentableVideo(videoId);
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  if (!isVideoVisibleTo(video, user)) return apiError(404, "NOT_FOUND", "视频不存在");

  let replyToUserId: string | null = null;
  if (parentId) {
    const parent = await prisma.comment.findFirst({
      where: { id: parentId, videoId },
      select: { id: true, userId: true, parentId: true, deletedAt: true },
    });
    if (!parent) return apiError(404, "NOT_FOUND", "被回复的评论不存在");
    // 已删除的评论只留占位；允许继续回复会让占位行一直被迫保留
    if (parent.deletedAt) return apiError(400, "PARENT_DELETED", "该评论已删除，无法回复");
    // 只做两级：对回复再回复时接口直接拒绝
    if (parent.parentId) return apiError(400, "INVALID_INPUT", "暂不支持三级回复");
    replyToUserId = parent.userId;
  }

  // 频控：数该用户在该视频下最近的评论行，两条查询都走 (videoId, createdAt) 索引。
  // 与弹幕一致，不另建计数表，多进程部署下也不会各算各的。
  const now = Date.now();
  const [burstCount, windowCount] = await Promise.all([
    prisma.comment.count({
      where: { videoId, userId: user.id, createdAt: { gte: new Date(now - COMMENT_MIN_INTERVAL_MS) } },
    }),
    prisma.comment.count({
      where: { videoId, userId: user.id, createdAt: { gte: new Date(now - COMMENT_RATE_WINDOW_MS) } },
    }),
  ]);
  if (burstCount > 0) {
    const waitSec = Math.ceil(COMMENT_MIN_INTERVAL_MS / 1000);
    return apiError(429, "RATE_LIMITED", `评论太快了，请 ${waitSec} 秒后再发`, {
      "Retry-After": String(waitSec),
    });
  }
  if (windowCount >= COMMENT_MAX_PER_WINDOW) {
    return apiError(
      429,
      "RATE_LIMITED",
      `10 分钟内最多评论 ${COMMENT_MAX_PER_WINDOW} 条，请稍后再试`,
      { "Retry-After": "60" },
    );
  }

  // 评论写入与计数自增放在同一笔批量事务里，避免出现「有评论但计数没涨」。
  // 检查 parent 与真正插入之间父评论可能被硬删，外键冲突（P2003）按「父评论已删除」返回。
  const created = await prisma
    .$transaction([
      prisma.comment.create({
        data: { videoId, userId: user.id, content, parentId },
        include: { user: { select: USER_SELECT } },
      }),
      prisma.video.update({ where: { id: videoId }, data: { commentCount: { increment: 1 } } }),
    ])
    .then(([row]) => row)
    .catch((error) => {
      if ((error as { code?: string }).code === "P2003") return null;
      throw error;
    });
  if (!created) return apiError(400, "PARENT_DELETED", "该评论已删除，无法回复");

  // 评论已落库；通知是旁路：回复通知给被回复者，根评论通知给视频作者。
  // 自己评论自己的内容由 notifySafely 内部拦掉，通知写失败也只记日志。
  await notifySafely({
    recipientId: replyToUserId ?? video.authorId,
    actorId: user.id,
    type: "COMMENT",
    videoId,
    commentId: created.id,
  });

  return ok(
    { item: { ...created, replies: [], canDelete: true } },
    { status: 201 },
  );
}

export const GET = withRouteLog("/api/comments", handleGET);
export const POST = withRouteLog("/api/comments", handlePOST);
