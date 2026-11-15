import { ForbiddenError, UnauthorizedError, requireAdmin } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { resetMfaForUser } from "@/lib/mfa-reset";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

const REASON_MAX = 200;

/**
 * 管理员重置指定用户的两步验证（应急通道）。
 * 不允许管理员重置自己：本人丢失验证器只能走服务器本地脚本 scripts/reset-mfa.ts。
 */
async function handlePOST(req: Request, ctx: { params: Promise<{ username: string }> }) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    if (error instanceof ForbiddenError) return apiError(403, "FORBIDDEN", "仅管理员可以重置两步验证");
    throw error;
  }

  const { username } = await ctx.params;
  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const reason = str(body.reason, REASON_MAX);
  if (!reason) return apiError(400, "INVALID_INPUT", "必须填写重置原因");

  // 显式确认：把目标用户名原样回填，避免选错人
  if (body.confirmUsername !== username) {
    return apiError(400, "CONFIRM_MISMATCH", "请把目标用户名原样填入 confirmUsername");
  }

  if (username === admin.username) {
    return apiError(400, "SELF_RESET_FORBIDDEN", "不能重置自己的两步验证，请在服务器上运行 scripts/reset-mfa.ts");
  }

  const result = await resetMfaForUser(
    username,
    { id: admin.id, label: `admin:${admin.username}`, source: "api" },
    reason,
  );
  if (result.status === "not_found") return apiError(404, "NOT_FOUND", "用户不存在");

  return ok(
    {
      user: { id: result.userId, username: result.username },
      mfaEnabled: false,
      changed: result.changed,
      sessionsRevoked: result.sessionsRevoked,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const POST = withRouteLog("/api/admin/users/[username]/mfa/reset", handlePOST);
