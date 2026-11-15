import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { issuePendingSecret } from "@/lib/mfa";
import { generateTotpSecret, otpauthUrl } from "@/lib/totp";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/**
 * 绑定第一步：生成密钥，写进 10 分钟有效的签名 cookie（不落库），
 * 同时返回 otpauth 链接。密钥明文只在这里返回一次，之后要用户自己扫进验证器。
 */
async function handlePOST() {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: viewer.id },
    select: { totpEnabled: true, email: true },
  });
  if (user.totpEnabled) return apiError(409, "MFA_ALREADY_ENABLED", "两步验证已开启，如需重绑请先关闭");

  const secret = generateTotpSecret();
  await issuePendingSecret(viewer.id, secret);

  return ok(
    {
      secret,
      otpauthUrl: otpauthUrl(secret, user.email),
      // 二维码由前端用 otpauthUrl 渲染，服务端不引入 QR 依赖
      expiresInSeconds: 600,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const POST = withRouteLog("/api/settings/mfa/setup", handlePOST);
