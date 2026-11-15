import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
import { issueChallenge } from "@/lib/mfa";

/**
 * 账号不存在时也拿这个哈希跑一次 scrypt，让两条分支的耗时落在同一量级。
 * 它不是任何真实账号的密码哈希，只用于抹平时间差。
 */
const DUMMY_PASSWORD_HASH =
  "scrypt$6a528c4a212e1375320127c527aae915$aafad8d2e62f50c67815841f21499da1937d41c1442cd83f0c0397d0081b8efeaa598d61d9c3f5c2471ad26d1b169be262b54dac0abea1bf9573bd6aa654c36a";

/** 第二步连续失败达到这个次数就锁定账号的 MFA 验证 */
const MFA_MAX_ATTEMPTS = 5;

export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const account = str(body.account, 120).toLowerCase();
  const password = str(body.password, 72);
  if (!account || !password) return apiError(400, "INVALID_INPUT", "请填写账号和密码");

  const user = await prisma.user.findFirst({
    // 已注销账号不能再登录；同一邮箱若已重新建号，会命中新的未注销行
    // email 用不区分大小写比对：入库路径虽已统一转小写，但历史/手工写入的大写行
    // 不应因此表现为「密码不对」
    where: {
      isDeleted: false,
      OR: [{ email: { equals: account, mode: "insensitive" } }, { username: account }],
    },
  });

  // 用户不存在也走一次等价的 scrypt，响应耗时与「密码错误」一致，避免按时间差枚举账号。
  // 两种失败对外都是同一句话，返回值不暴露差集。
  const passwordOk = await verifyPassword(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!user || !passwordOk) {
    return apiError(401, "INVALID_CREDENTIALS", "账号或密码不正确");
  }

  // 两步验证锁定窗口内不再发挑战。这段判断在密码校验之后，
  // 因此不会向未通过密码的人泄露「该账号是否存在 / 是否开了 MFA」。
  if (user.mfaLockedUntil && user.mfaLockedUntil.getTime() > Date.now()) {
    const retryAfter = Math.max(1, Math.ceil((user.mfaLockedUntil.getTime() - Date.now()) / 1000));
    return apiError(429, "MFA_LOCKED", "两步验证失败次数过多，请稍后再试", {
      "Retry-After": String(retryAfter),
    });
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
