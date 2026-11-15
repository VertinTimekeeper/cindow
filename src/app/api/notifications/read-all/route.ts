import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { markAllNotificationsRead } from "@/lib/notifications";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/** 全部标为已读：只影响自己的通知；重复调用幂等，返回本次实际更新条数 */
async function handlePOST() {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const updated = await markAllNotificationsRead(viewer.id);
  return ok({ updated, unreadCount: 0 }, { headers: { "Cache-Control": "no-store" } });
}

export const POST = withRouteLog("/api/notifications/read-all", handlePOST);
