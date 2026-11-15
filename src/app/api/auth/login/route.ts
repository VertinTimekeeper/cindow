import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { issueChallenge } from "@/lib/mfa";

export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const account = str(body.account, 120).toLowerCase();
  const password = str(body.password, 72);
  if (!account || !password) return apiError(400, "INVALID_INPUT", "请填写账号和密码");

  const user = await prisma.user.findFirst({
    where: { OR: [{ email: account }, { username: account }] },
  });

  // 不区分「用户不存在」和「密码错误」，避免账号枚举
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return apiError(401, "INVALID_CREDENTIALS", "账号或密码不正确");
  }

  // 开了两步验证：密码正确也先不发会话，只发 5 分钟挑战
  if (user.totpEnabled) {
    await issueChallenge(user.id);
    return ok(
      { mfaRequired: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  await createSession(user.id);
  return ok({
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      role: user.role,
      totpEnabled: user.totpEnabled,
    },
  });
}
