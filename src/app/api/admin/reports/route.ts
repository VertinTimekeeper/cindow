import { ForbiddenError, UnauthorizedError, requireAdmin } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { decodeActionCursor, encodeActionCursor, pageLimit } from "@/lib/personal";
import { prisma } from "@/lib/db";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

const STATUSES = ["pending", "handled", "dismissed", "all"] as const;
type StatusFilter = (typeof STATUSES)[number];

/**
 * 管理员举报队列（G13）。
 *
 * - 仅 ADMIN；非管理员返回 403（页面入口不显示不等于接口安全）。
 * - status=pending|handled|dismissed|all，缺省 pending。
 * - 时间游标分页：Report 没有 (createdAt, id) 唯一键，不能直接复用 Prisma cursor，
 *   因此用 createdAt + id 的元组条件；响应返回 nextCursor，按 (createdAt DESC, id DESC) 稳定翻页。
 * - 返回视频与举报人摘要，供后台按视频合并展示；评论/用户举报的 video 为 null。
 */
async function handleGET(req: Request) {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    if (error instanceof ForbiddenError) return apiError(403, "FORBIDDEN", "仅管理员可以查看举报队列");
    throw error;
  }

  const url = new URL(req.url);
  const rawStatus = url.searchParams.get("status") ?? "pending";
  if (!STATUSES.includes(rawStatus as StatusFilter)) {
    return apiError(400, "INVALID_INPUT", "status 只能是 pending / handled / dismissed / all");
  }
  const status = rawStatus as StatusFilter;

  const limit = pageLimit(url.searchParams.get("limit"));
  const cursor = decodeActionCursor(url.searchParams.get("cursor"));

  const rows = await prisma.report.findMany({
    where: {
      ...(status === "all" ? {} : { status }),
      ...(cursor
        ? {
            OR: [
              { createdAt: { lt: cursor.t } },
              { createdAt: cursor.t, id: { lt: cursor.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: {
      id: true,
      targetType: true,
      targetId: true,
      reason: true,
      detail: true,
      status: true,
      createdAt: true,
      videoId: true,
      video: {
        select: {
          id: true,
          title: true,
          visibility: true,
          isHidden: true,
          isDeleted: true,
          author: { select: { username: true, displayName: true } },
        },
      },
      reporter: { select: { username: true, displayName: true } },
    },
  });

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];

  return ok(
    {
      items,
      nextCursor: hasMore && last ? encodeActionCursor(last.createdAt, last.id) : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const GET = withRouteLog("/api/admin/reports", handleGET);
