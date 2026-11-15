import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { clearChallenge, consumeRecoveryCode, readChallenge } from "@/lib/mfa";
import { verifyTotp } from "@/lib/totp";

export const runtime = "nodejs";

/**
 * 登录第二步：读短时挑战 cookie，校验 TOTP 或恢复码，通过后才发会话。
 * 恢复码用一次即作废（从哈希数组里删掉）。
 */
export async function POST(req: Request) {
  const userId = await readChallenge();
  if (!userId) return apiError(401, "CHALLENGE_EXPIRED", "登录验证已过期，请重新输入密码");

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const code = str(body.code, 32);
  if (!code) return apiError(400, "INVALID_INPUT", "请输入验证码或恢复码");

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      role: true,
      totpEnabled: true,
      totpSecret: true,
      recoveryCodeHashes: true,
    },
  });
  if (!user || !user.totpEnabled || !user.totpSecret) {
    await clearChallenge();
    return apiError(409, "MFA_NOT_ENABLED", "该账号未开启两步验证，请重新登录");
  }

  let usedRecoveryCode = false;
  if (verifyTotp(user.totpSecret, code)) {
    usedRecoveryCode = false;
  } else {
    const remaining = await consumeRecoveryCode(user.recoveryCodeHashes, code);
    if (!remaining) return apiError(400, "INVALID_CODE", "验证码或恢复码不正确");
    // 恢复码一次性：校验通过立即删掉对应的哈希
    await prisma.user.update({ where: { id: user.id }, data: { recoveryCodeHashes: remaining } });
    usedRecoveryCode = true;
  }

  await clearChallenge();
  await createSession(user.id);

  return ok(
    {
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        role: user.role,
      },
      usedRecoveryCode,
      recoveryCodesRemaining: usedRecoveryCode
        ? (await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { recoveryCodeHashes: true } }))
            .recoveryCodeHashes.length
        : user.recoveryCodeHashes.length,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
