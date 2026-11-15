import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { markNotificationRead } from "@/lib/notifications";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/**
 * 单条标为已读。只能操作自己的通知：
 * 别人的通知与不存在的通知都返回 404，不泄露存在性。
 */
async function handlePATCH(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const found = await markNotificationRead(viewer.id, id);
  if (!found) return apiError(404, "NOT_FOUND", "通知不存在");

  return ok({ id, read: true }, { headers: { "Cache-Control": "no-store" } });
}

export const PATCH = withRouteLog("/api/notifications/[id]", handlePATCH);
