import { UnauthorizedError, requireUser, destroySession } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson } from "@/lib/http";
import {
  changePassword,
  PASSWORD_MAX_LENGTH,
  validateNewPassword,
} from "@/lib/account-lifecycle";

export const runtime = "nodejs";

/** 自助改密码：校验旧密码，成功后删除该用户全部 session 行（ADR-0001） */
export async function POST(req: Request) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword.trim() : "";
  const rawNewPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  if (!currentPassword || !rawNewPassword) {
    return apiError(400, "INVALID_INPUT", "请填写当前密码与新密码");
  }
  if (rawNewPassword.length > PASSWORD_MAX_LENGTH) {
    return apiError(400, "INVALID_INPUT", `新密码不能超过 ${PASSWORD_MAX_LENGTH} 位`);
  }

  const newPassword = rawNewPassword.trim();
  const invalid = validateNewPassword(newPassword);
  if (invalid) return apiError(400, "INVALID_INPUT", invalid);

  const result = await changePassword({
    userId: viewer.id,
    currentPassword,
    newPassword,
  });

  if (result.status === "not_found") return apiError(401, "UNAUTHORIZED", "账号不可用，请重新登录");
  if (result.status === "invalid_password") {
    return apiError(400, "INVALID_PASSWORD", "当前密码不正确");
  }

  // 全部会话行已删除，当前 Cookie 也随之失效；显式清掉，避免浏览器继续携带无效 token
  await destroySession();

  return ok(
    { passwordChanged: true, sessionsRevoked: result.sessionsRevoked, reloginRequired: true },
    { headers: { "Cache-Control": "no-store" } },
  );
}
