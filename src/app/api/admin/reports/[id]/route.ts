import { ForbiddenError, UnauthorizedError, requireAdmin } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

const NEXT_STATUSES = ["handled", "dismissed"] as const;
type NextStatus = (typeof NEXT_STATUSES)[number];

/**
 * 处置单条举报：handled（已处理）或 dismissed（已忽略）。
 *
 * 评论 / 用户的举报没有「下架视频」这个动作，只能在这里标记处置状态；
 * 视频举报的 handled 通常由 PATCH /api/admin/videos/[id]（下架时批量处理）完成。
 * 只改 Report.status，不动被举报内容；动作写 JSONL 审计，可追溯操作者与原因。
 */
async function handlePATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    if (error instanceof ForbiddenError) return apiError(403, "FORBIDDEN", "仅管理员可以处置举报");
    throw error;
  }

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const status = str(body.status, 20);
  if (!NEXT_STATUSES.includes(status as NextStatus)) {
    return apiError(400, "INVALID_INPUT", "status 只能是 handled 或 dismissed");
  }
  const note = str(body.note, 200);

  const { id } = await ctx.params;
  const report = await prisma.report.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      targetType: true,
      targetId: true,
      reporter: { select: { username: true } },
    },
  });
  if (!report) return apiError(404, "NOT_FOUND", "举报不存在");

  if (report.status === status) {
    return ok(
      { report: { id, status }, unchanged: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  await prisma.report.update({ where: { id }, data: { status } });

  const action = status === "handled" ? "report.handled" : "report.dismissed";
  await writeAudit({
    action,
    source: "api",
    actorId: admin.id,
    actorLabel: admin.username,
    targetId: report.targetId,
    targetUsername: report.reporter.username,
    reason: `${report.targetType} 举报 ${report.id} → ${status}${note ? ` · ${note}` : ""}`,
    changed: true,
    sessionsRevoked: 0,
  }).catch((error) => console.error(`[audit] ${action}`, error));

  return ok(
    { report: { id, status }, unchanged: false },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const PATCH = withRouteLog("/api/admin/reports/[id]", handlePATCH);
