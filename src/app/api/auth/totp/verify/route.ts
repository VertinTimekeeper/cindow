import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { clearChallenge, consumeRecoveryCode, readChallenge } from "@/lib/mfa";
import { verifyTotp } from "@/lib/totp";

export const runtime = "nodejs";

/** 连续失败到 5 次锁定 15 分钟：足够挡住 10^6 量级的在线穷举，又不会把用户长期关在门外 */
const MFA_MAX_ATTEMPTS = 5;
const MFA_LOCK_MINUTES = 15;

/**
 * 登录第二步：读短时挑战 cookie，校验 TOTP 或恢复码，通过后才发会话。
 *
 * 失败计数存在 User 行上，不放在挑战 cookie 里 —— 客户端保留旧 cookie 重放也无法把计数清零。
 * 挑战本身仍是无状态签名，但账号级锁定让「作废旧挑战」不依赖删 cookie：
 * 锁定期内任何挑战都通不过，5 次失败后还会顺手删掉当前 cookie。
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
      isDeleted: true,
      totpEnabled: true,
      totpSecret: true,
      recoveryCodeHashes: true,
      mfaFailedAttempts: true,
      mfaLockedUntil: true,
    },
  });
  // 挑战签发后账号可能刚被注销：不能再为已注销账号创建会话
  if (user?.isDeleted) {
    await clearChallenge();
    return apiError(401, "ACCOUNT_DELETED", "该账号已注销，无法登录");
  }
  if (!user || !user.totpEnabled || !user.totpSecret) {
    await clearChallenge();
    return apiError(409, "MFA_NOT_ENABLED", "该账号未开启两步验证，请重新登录");
  }

  if (user.mfaLockedUntil && user.mfaLockedUntil.getTime() > Date.now()) {
    const retryAfter = Math.max(1, Math.ceil((user.mfaLockedUntil.getTime() - Date.now()) / 1000));
    return apiError(429, "MFA_LOCKED", "两步验证失败次数过多，请稍后重新登录", {
      "Retry-After": String(retryAfter),
    });
  }

  let usedRecoveryCode = false;
  let remainingCodes = user.recoveryCodeHashes;
  let matched = false;

  if (verifyTotp(user.totpSecret, code)) {
    matched = true;
  } else {
    const remaining = await consumeRecoveryCode(user.recoveryCodeHashes, code);
    if (remaining) {
      matched = true;
      usedRecoveryCode = true;
      remainingCodes = remaining;
    }
  }

  if (!matched) {
    const attempts = user.mfaFailedAttempts + 1;
    if (attempts >= MFA_MAX_ATTEMPTS) {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          mfaFailedAttempts: 0,
          mfaLockedUntil: new Date(Date.now() + MFA_LOCK_MINUTES * 60 * 1000),
        },
      });
      await clearChallenge();
      return apiError(429, "MFA_LOCKED", `验证失败次数过多，请 ${MFA_LOCK_MINUTES} 分钟后重新登录`, {
        "Retry-After": String(MFA_LOCK_MINUTES * 60),
      });
    }
    await prisma.user.update({ where: { id: user.id }, data: { mfaFailedAttempts: attempts } });
    return apiError(
      400,
      "INVALID_CODE",
      `验证码或恢复码不正确，还可尝试 ${MFA_MAX_ATTEMPTS - attempts} 次`,
    );
  }

  // 成功：清零失败计数与锁定，并（若用了恢复码）让该码作废
  await prisma.user.update({
    where: { id: user.id },
    data: { mfaFailedAttempts: 0, mfaLockedUntil: null, recoveryCodeHashes: remainingCodes },
  });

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
      recoveryCodesRemaining: remainingCodes.length,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
