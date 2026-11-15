import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { withRouteLog } from "@/lib/route-log";
import {
  listAccountSessions,
  revokeAccountSession,
  revokeOtherAccountSessions,
} from "@/lib/account-sessions";

export const runtime = "nodejs";

/** 登录设备列表：只回派生 handle 与时间，不回 Cookie 令牌本身（见 lib/account-sessions.ts） */
async function handleGET() {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const sessions = await listAccountSessions(viewer.id);
  return ok({ sessions }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * 撤销会话：
 * - { action: "revoke", handle }       撤销指定设备
 * - { action: "revoke-others" }        保留当前设备，退出其余全部设备
 * 当前会话不在这里撤销：请走 /api/auth/logout，避免接口返回成功但浏览器 Cookie 还留着。
 */
async function handlePOST(req: Request) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const action = str(body.action, 24);

  if (action === "revoke-others") {
    const revoked = await revokeOtherAccountSessions(viewer.id);
    return ok({ revoked }, { headers: { "Cache-Control": "no-store" } });
  }

  if (action === "revoke") {
    const handle = str(body.handle, 64);
    if (!handle) return apiError(400, "INVALID_INPUT", "缺少会话标识");

    const sessions = await listAccountSessions(viewer.id);
    if (sessions.some((session) => session.current && session.handle === handle)) {
      return apiError(400, "CANNOT_REVOKE_CURRENT", "当前设备请使用「退出登录」");
    }

    const revoked = await revokeAccountSession(viewer.id, handle);
    if (!revoked) return apiError(404, "NOT_FOUND", "该设备已失效或不存在");
    return ok({ revoked: 1 }, { headers: { "Cache-Control": "no-store" } });
  }

  return apiError(400, "INVALID_INPUT", "action 只能是 revoke 或 revoke-others");
}

export const GET = withRouteLog("/api/settings/sessions", handleGET);
export const POST = withRouteLog("/api/settings/sessions", handlePOST);
