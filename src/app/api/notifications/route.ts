import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { decodeActionCursor, encodeActionCursor, pageLimit } from "@/lib/personal";
import { countUnreadNotifications, listNotifications } from "@/lib/notifications";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/**
 * 通知列表：只返回当前登录用户自己的通知。
 * 游标分页按 (createdAt DESC, id DESC)，同时带回未读数，页面一次请求即可渲染完整状态。
 */
async function handleGET(req: Request) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const url = new URL(req.url);
  const limit = pageLimit(url.searchParams.get("limit"));
  const cursor = decodeActionCursor(url.searchParams.get("cursor"));

  const [{ items, nextCursor }, unreadCount] = await Promise.all([
    listNotifications({ recipientId: viewer.id, limit, cursor }),
    countUnreadNotifications(viewer.id),
  ]);

  return ok(
    {
      items,
      nextCursor: nextCursor ? encodeActionCursor(nextCursor.t, nextCursor.id) : null,
      unreadCount,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const GET = withRouteLog("/api/notifications", handleGET);
