import { UnauthorizedError, requireUser, destroySession } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { deleteAccount } from "@/lib/account-lifecycle";

export const runtime = "nodejs";

/**
 * 自助注销账号。
 * 身份验证：当前会话 + 密码 +（开启两步验证时）TOTP 动态码或恢复码；
 * 清理范围与保留期按 docs/legal/data-compliance.md §6.1，不新增冷却期。
 */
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

  const password = typeof body.password === "string" ? body.password.trim() : "";
  const code = str(body.code, 32);
  const confirmUsername = str(body.confirmUsername, 64);
  if (!password) return apiError(400, "INVALID_INPUT", "请输入当前密码");
  if (!confirmUsername) return apiError(400, "INVALID_INPUT", "请输入用户名以确认注销");

  const result = await deleteAccount({
    userId: viewer.id,
    password,
    code,
    confirmUsername,
    actorLabel: `user:${viewer.username}`,
  });

  if (result.status === "not_found") return apiError(401, "UNAUTHORIZED", "账号不可用，请重新登录");
  if (result.status === "confirm_mismatch") {
    return apiError(400, "CONFIRM_MISMATCH", "用户名与当前账号不一致");
  }
  if (result.status === "invalid_password") {
    return apiError(400, "INVALID_PASSWORD", "当前密码不正确");
  }
  if (result.status === "invalid_code") {
    return apiError(400, "INVALID_CODE", "两步验证码或恢复码不正确");
  }

  // 注销已在事务中删除该用户全部会话；这里再清掉浏览器 Cookie
  await destroySession();

  return ok(
    {
      deleted: true,
      sessionsRevoked: result.sessionsRevoked,
      transferred: result.transferred,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
