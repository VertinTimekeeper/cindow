import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { prisma } from "@/lib/db";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/**
 * 删除自己的弹幕（管理员治理入口不在本轮范围，见 docs/open-questions-danmaku.md）。
 * 硬删 + 同事务把 Video.danmakuCount 减 1；计数已经是 0 时不再往下减。
 */
async function handleDELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const row = await prisma.danmaku.findUnique({
    where: { id },
    select: { id: true, videoId: true, userId: true },
  });
  if (!row) return apiError(404, "NOT_FOUND", "弹幕不存在");
  if (row.userId !== viewer.id) return apiError(403, "FORBIDDEN", "只能删除自己的弹幕");

  try {
    await prisma.$transaction([
      prisma.danmaku.delete({ where: { id } }),
      prisma.video.updateMany({
        where: { id: row.videoId, danmakuCount: { gt: 0 } },
        data: { danmakuCount: { decrement: 1 } },
      }),
    ]);
  } catch (error) {
    // 并发重复删除：另一笔请求已经删掉，按已删除处理
    if ((error as { code?: string })?.code === "P2025") {
      return ok(
        { id, deleted: true, videoId: row.videoId },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    throw error;
  }

  return ok(
    { id, deleted: true, videoId: row.videoId },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const DELETE = withRouteLog("/api/danmaku/[id]", handleDELETE);
