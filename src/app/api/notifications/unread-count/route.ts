import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { countUnreadNotifications } from "@/lib/notifications";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/** 未读数：页头铃铛角标用，只数自己的未读通知 */
async function handleGET() {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const unreadCount = await countUnreadNotifications(viewer.id);
  return ok({ unreadCount }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = withRouteLog("/api/notifications/unread-count", handleGET);
