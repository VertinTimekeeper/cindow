import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { deleteComment } from "@/lib/comments";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/**
 * 作者删除自己的评论（只能删自己的，管理员入口在 /api/admin/comments/[id]）。
 * 无子回复直接硬删，有子回复转 tombstone，子回复保留。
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
  const result = await deleteComment({
    commentId: id,
    actorId: viewer.id,
    actorRole: viewer.role,
    via: "self",
  });

  if (result.status === "not_found") return apiError(404, "NOT_FOUND", "评论不存在");
  if (result.status === "forbidden") return apiError(403, "FORBIDDEN", "只能删除自己的评论");

  if (result.status === "already_deleted") {
    return ok(
      { commentId: id, deleted: true, mode: "already", videoId: result.videoId },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  return ok(
    { commentId: id, deleted: true, mode: result.mode, videoId: result.videoId },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const DELETE = withRouteLog("/api/comments/[id]", handleDELETE);
