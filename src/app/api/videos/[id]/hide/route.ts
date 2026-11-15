import { prisma } from "@/lib/db";
import { ForbiddenError, UnauthorizedError, requireAdmin } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson } from "@/lib/http";
import { withRouteLog } from "@/lib/route-log";

/**
 * 管理员隐藏 / 取消隐藏视频（is_hidden）。
 * 台账「is_hidden 与 is_unlisted 的归属」：is_hidden 仅 ADMIN 可写，作者自设隐藏走 visibility=unlisted。
 * 隐藏只改可见性，不碰文件与转码状态。
 */
async function handlePOST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    if (error instanceof ForbiddenError) return apiError(403, "FORBIDDEN", "仅管理员可以隐藏视频");
    throw error;
  }

  const { id } = await ctx.params;
  const body = await readJson(req);
  const hidden = typeof body?.hidden === "boolean" ? body.hidden : true;

  const video = await prisma.video.findFirst({
    where: { id, isDeleted: false },
    select: { id: true },
  });
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");

  const updated = await prisma.video.update({
    where: { id },
    data: { isHidden: hidden },
    select: { id: true, isHidden: true },
  });

  return ok({ video: updated });
}

export const POST = withRouteLog("/api/videos/[id]/hide", handlePOST);
