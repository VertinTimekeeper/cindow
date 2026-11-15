import { prisma } from "@/lib/db";
import { ForbiddenError, UnauthorizedError, requireAdmin } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { writeAudit } from "@/lib/audit";
import { deleteComment } from "@/lib/comments";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/**
 * 管理员删除评论（治理入口）。与作者入口 /api/comments/[id] 分离：
 * 这里只认 ADMIN，不要求操作者是评论作者；删除动作写一条审计。
 * 删除规则与作者入口一致：无子回复硬删，有子回复转 tombstone。
 */
async function handleDELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    if (error instanceof ForbiddenError) return apiError(403, "FORBIDDEN", "仅管理员可以删除评论");
    throw error;
  }

  const { id } = await ctx.params;
  const comment = await prisma.comment.findUnique({
    where: { id },
    select: { id: true, videoId: true, user: { select: { username: true } } },
  });

  const result = await deleteComment({
    commentId: id,
    actorId: admin.id,
    actorRole: admin.role,
    via: "admin",
  });

  if (result.status === "not_found") return apiError(404, "NOT_FOUND", "评论不存在");
  if (result.status === "forbidden") return apiError(403, "FORBIDDEN", "仅管理员可以删除评论");

  if (result.status === "already_deleted") {
    return ok(
      { commentId: id, deleted: true, mode: "already", videoId: result.videoId },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  if (comment) {
    await writeAudit({
      action: "comment.delete",
      source: "api",
      actorId: admin.id,
      actorLabel: admin.username,
      targetId: id,
      targetUsername: comment.user.username,
      reason: "管理员删除评论",
      changed: true,
      sessionsRevoked: 0,
    }).catch((error) => console.error("[audit] comment.delete", error));
  }

  return ok(
    { commentId: id, deleted: true, mode: result.mode, videoId: result.videoId },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const DELETE = withRouteLog("/api/admin/comments/[id]", handleDELETE);
