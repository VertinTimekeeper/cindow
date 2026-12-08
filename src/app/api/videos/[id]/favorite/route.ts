import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { visibleVideoWhere } from "@/lib/personal";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/** 收藏 / 取消收藏：只作用在自己身上，视频必须当前可见 */
async function resolveVideo(videoId: string, viewer: { id: string; role: string }) {
  return prisma.video.findFirst({
    where: { id: videoId, ...visibleVideoWhere(viewer) },
    select: { id: true },
  });
}

async function handlePOST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const video = await resolveVideo(id, viewer);
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");

  const existing = await prisma.favorite.findUnique({
    where: { userId_videoId: { userId: viewer.id, videoId: id } },
    select: { userId: true },
  });

  // 重复收藏保持幂等：已经收过就只回状态，不再涨计数
  if (!existing) {
    await prisma.$transaction([
      prisma.favorite.create({ data: { userId: viewer.id, videoId: id } }),
      prisma.video.update({ where: { id }, data: { favoriteCount: { increment: 1 } } }),
    ]);
  }

  return ok({ favorited: true }, { headers: { "Cache-Control": "no-store" } });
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
  const removed = await prisma.favorite.deleteMany({ where: { userId: viewer.id, videoId: id } });

  // 只有真删掉了才回退计数，避免重复取消把计数减成负数
  if (removed.count > 0) {
    await prisma.video.update({ where: { id }, data: { favoriteCount: { decrement: 1 } } }).catch(() => {});
  }

  return ok({ favorited: false }, { headers: { "Cache-Control": "no-store" } });
}

export const POST = withRouteLog("/api/videos/[id]/favorite", handlePOST);
export const DELETE = withRouteLog("/api/videos/[id]/favorite", handleDELETE);
