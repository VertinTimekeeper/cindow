import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";

export const runtime = "nodejs";

/** 两步验证状态：只回是否开启与剩余恢复码数量，绝不回密钥 */
export async function GET() {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: viewer.id },
    select: { totpEnabled: true, recoveryCodeHashes: true },
  });

  return ok(
    { enabled: user.totpEnabled, recoveryCodesRemaining: user.recoveryCodeHashes.length },
    { headers: { "Cache-Control": "no-store" } },
  );
}
