import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { clearPendingSecret, generateRecoveryCodes, readPendingSecret } from "@/lib/mfa";
import { verifyTotp } from "@/lib/totp";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/**
 * 绑定第二步：用待绑定密钥校验一次动态码，通过后才把密钥落库并开启。
 * 校验失败时密钥仍只在 cookie 里，不会留下半启用的状态。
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

  const code = str(body.code, 12);
  if (!code) return apiError(400, "INVALID_INPUT", "请输入验证器上的 6 位验证码");

  const secret = await readPendingSecret(viewer.id);
  if (!secret) return apiError(409, "MFA_SETUP_EXPIRED", "绑定会话已过期，请重新开始绑定");

  if (!verifyTotp(secret, code)) return apiError(400, "INVALID_CODE", "验证码不正确");

  const { plain, hashes } = await generateRecoveryCodes();

  await prisma.user.update({
    where: { id: viewer.id },
    data: { totpSecret: secret, totpEnabled: true, recoveryCodeHashes: hashes },
  });
  await clearPendingSecret();

  // 恢复码明文只在这里返回一次，库里只有哈希
  return ok(
    { enabled: true, recoveryCodes: plain },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const POST = withRouteLog("/api/settings/mfa/enable", handlePOST);
