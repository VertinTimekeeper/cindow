import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { consumeRecoveryCode } from "@/lib/mfa";
import { verifyTotp } from "@/lib/totp";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/** 关闭两步验证：TOTP 动态码或恢复码任一通过即可 */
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

  const code = str(body.code, 32);
  const recoveryCode = str(body.recoveryCode, 32);
  if (!code && !recoveryCode) return apiError(400, "INVALID_INPUT", "需要验证码或恢复码");

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: viewer.id },
    select: { totpEnabled: true, totpSecret: true, recoveryCodeHashes: true },
  });
  if (!user.totpEnabled) return apiError(409, "MFA_NOT_ENABLED", "两步验证尚未开启");

  const okByTotp = Boolean(code && user.totpSecret && verifyTotp(user.totpSecret, code));
  const okByRecovery = recoveryCode ? Boolean(await consumeRecoveryCode(user.recoveryCodeHashes, recoveryCode)) : false;
  if (!okByTotp && !okByRecovery) return apiError(400, "INVALID_CODE", "验证码或恢复码不正确");

  await prisma.user.update({
    where: { id: viewer.id },
    data: { totpEnabled: false, totpSecret: null, recoveryCodeHashes: [] },
  });

  return ok({ enabled: false }, { headers: { "Cache-Control": "no-store" } });
}

export const POST = withRouteLog("/api/settings/mfa/disable", handlePOST);
