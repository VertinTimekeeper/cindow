import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { generateRecoveryCodes } from "@/lib/mfa";
import { verifyTotp } from "@/lib/totp";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/**
 * 重新生成恢复码：必须用当前的 TOTP 动态码验证（恢复码不能用来换恢复码，
 * 否则丢一份恢复码就等于能无限续命）。旧码整体作废。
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

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: viewer.id },
    select: { totpEnabled: true, totpSecret: true },
  });
  if (!user.totpEnabled || !user.totpSecret) {
    return apiError(409, "MFA_NOT_ENABLED", "两步验证尚未开启");
  }
  if (!verifyTotp(user.totpSecret, code)) return apiError(400, "INVALID_CODE", "验证码不正确");

  const { plain, hashes } = await generateRecoveryCodes();
  await prisma.user.update({ where: { id: viewer.id }, data: { recoveryCodeHashes: hashes } });

  return ok({ recoveryCodes: plain }, { headers: { "Cache-Control": "no-store" } });
}

export const POST = withRouteLog("/api/settings/mfa/recovery-codes", handlePOST);
