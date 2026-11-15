import { ForbiddenError, UnauthorizedError, requireAdmin } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { softDeleteVideo } from "@/lib/deletion";
import { isTakedownReason, takedownReasonLabel } from "@/app/admin/_lib/reasons";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/**
 * 管理员对单条视频的治理动作（F15）。
 *
 * PATCH body: { action: "hide" | "restore", reason?, note? }
 * - hide：isHidden=true，reason 必须是四选一的下架原因；同一事务里把该视频 pending 的举报
 *   置为 handled，避免下架后队列里还挂着已处置的视频。不碰 isDeleted（软删不可恢复）。
 * - restore：isHidden=false，恢复后重新出现在列表与搜索；note 选填。
 * 两者都写 JSONL 审计（操作者、对象、原因）。已有的 DELETE 仍保留为不可恢复的治理软删。
 */
async function handlePATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    if (error instanceof ForbiddenError) return apiError(403, "FORBIDDEN", "仅管理员可以下架或恢复视频");
    throw error;
  }

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const action = body.action;
  if (action !== "hide" && action !== "restore") {
    return apiError(400, "INVALID_INPUT", "action 只能是 hide 或 restore");
  }
  const note = str(body.note, 200);

  const { id } = await ctx.params;
  const video = await prisma.video.findFirst({
    where: { id, isDeleted: false },
    select: {
      id: true,
      isHidden: true,
      author: { select: { username: true } },
    },
  });
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在或已软删");

  if (action === "hide") {
    if (!isTakedownReason(body.reason)) {
      return apiError(
        400,
        "INVALID_INPUT",
        "下架原因必须是 copyright / violation / author_request / other",
      );
    }

    if (video.isHidden) {
      // 已处于下架状态时不再改视频行，但仍然把下架之后新产生的举报一并标为已处理，
      // 避免「视频已下架、举报队列却永远 pending」的死角。
      const swept = await prisma.report.updateMany({
        where: { videoId: id, status: "pending" },
        data: { status: "handled" },
      });
      return ok(
        { id, action, hidden: true, unchanged: true, handledReports: swept.count },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const [updated, handled] = await prisma.$transaction([
      prisma.video.update({
        where: { id },
        data: { isHidden: true },
        select: { id: true, isHidden: true },
      }),
      prisma.report.updateMany({
        where: { videoId: id, status: "pending" },
        data: { status: "handled" },
      }),
    ]);

    await writeAudit({
      action: "video.hide",
      source: "api",
      actorId: admin.id,
      actorLabel: admin.username,
      targetId: id,
      targetUsername: video.author.username,
      reason: `${takedownReasonLabel(body.reason)}${note ? ` · ${note}` : ""}`,
      changed: true,
      sessionsRevoked: 0,
    }).catch((error) => console.error("[audit] video.hide", error));

    return ok(
      { id, action, hidden: updated.isHidden, unchanged: false, handledReports: handled.count },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!video.isHidden) {
    return ok(
      { id, action, hidden: false, unchanged: true, handledReports: 0 },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  await prisma.video.update({ where: { id }, data: { isHidden: false } });

  await writeAudit({
    action: "video.restore",
    source: "api",
    actorId: admin.id,
    actorLabel: admin.username,
    targetId: id,
    targetUsername: video.author.username,
    reason: note || "管理员恢复",
    changed: true,
    sessionsRevoked: 0,
  }).catch((error) => console.error("[audit] video.restore", error));

  return ok(
    { id, action, hidden: false, unchanged: false, handledReports: 0 },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * 管理员删除（治理下架）视频。与作者入口 DELETE /api/videos/[id] 分开：
 * 这里只认 ADMIN，必须填写原因，写审计并记录 deletedBy/deletedByRole=ADMIN。
 * 同样只做软删；物理文件与 30 天硬删由运维任务处理。
 */
async function handleDELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    if (error instanceof ForbiddenError) return apiError(403, "FORBIDDEN", "仅管理员可以删除视频");
    throw error;
  }

  const body = await readJson(req);
  const reason = str(body?.reason, 200);
  if (!reason) return apiError(400, "INVALID_INPUT", "管理员删除必须填写原因");

  const { id } = await ctx.params;
  const result = await softDeleteVideo({
    videoId: id,
    actorId: admin.id,
    actorRole: admin.role,
    via: "admin",
    reason,
  });

  if (result.status === "not_found") return apiError(404, "NOT_FOUND", "视频不存在");
  if (result.status === "forbidden") return apiError(403, "FORBIDDEN", "仅管理员可以删除视频");

  if (result.status === "deleted") {
    await writeAudit({
      action: "video.delete",
      source: "api",
      actorId: admin.id,
      actorLabel: admin.username,
      targetId: id,
      targetUsername: result.authorUsername,
      reason,
      changed: true,
      sessionsRevoked: 0,
    }).catch((error) => console.error("[audit] video.delete", error));
  }

  return ok(
    { id, deleted: true, already: result.status === "already_deleted" },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const DELETE = withRouteLog("/api/admin/videos/[id]", handleDELETE);
export const PATCH = withRouteLog("/api/admin/videos/[id]", handlePATCH);
