import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { getEngagementState, likeVideo, unlikeVideo } from "@/lib/engagement";
import { notifySafely } from "@/lib/notifications";
import { VISIBLE_VIDEO } from "@/lib/personal";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

async function resolveVideo(videoId: string) {
  return prisma.video.findFirst({
    where: { id: videoId, ...VISIBLE_VIDEO },
    select: { id: true, authorId: true, visibility: true },
  });
}

/** 与 /watch/[id] 同口径：private 仅作者与管理员可见，其他人按「不存在」处理 */
function isVisibleTo(
  video: { visibility: string; authorId: string },
  viewer: { id: string; role: string },
) {
  return video.visibility !== "private" || video.authorId === viewer.id || viewer.role === "ADMIN";
}

/**
 * 点赞 / 取消点赞 / 读状态。
 * 重复点击与并发重复请求都由 VideoLike 主键 (userId, videoId) 兜底：
 * POST 只会在真正插入关系行时计数 +1，DELETE 只在真的删掉行时 -1。
 */
async function handlePOST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const video = await resolveVideo(id);
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  if (!isVisibleTo(video, viewer)) return apiError(404, "NOT_FOUND", "视频不存在");

  const result = await likeVideo(viewer.id, id);

  // 只有真正新增点赞关系时才发通知；重复点击 created=false，不会重复刷
  if (result.created) {
    await notifySafely({
      recipientId: video.authorId,
      actorId: viewer.id,
      type: "LIKE",
      videoId: id,
    });
  }

  return ok(
    { videoId: id, liked: true, created: result.created, likeCount: result.likeCount },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function handleDELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const video = await resolveVideo(id);
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  if (!isVisibleTo(video, viewer)) return apiError(404, "NOT_FOUND", "视频不存在");

  const result = await unlikeVideo(viewer.id, id);
  return ok(
    { videoId: id, liked: false, removed: result.removed, likeCount: result.likeCount },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function handleGET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const video = await resolveVideo(id);
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  if (!isVisibleTo(video, viewer)) return apiError(404, "NOT_FOUND", "视频不存在");

  const state = await getEngagementState(viewer.id, id);
  return ok(
    { videoId: id, liked: state.liked, likeCount: state.likeCount },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const POST = withRouteLog("/api/videos/[id]/like", handlePOST);
export const DELETE = withRouteLog("/api/videos/[id]/like", handleDELETE);
export const GET = withRouteLog("/api/videos/[id]/like", handleGET);
