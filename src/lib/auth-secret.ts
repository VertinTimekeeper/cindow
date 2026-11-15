/**
 * AUTH_SECRET 的唯一读取处。
 *
 * 生产环境缺失一律 fail-closed：启动期由 src/instrumentation.ts 直接拒绝启动，
 * 运行期任何误用也会抛错，不会静默降级成弱密钥。
 * 本地开发允许回退到固定开发密钥，但只在首次使用时打一次显著警告。
 */
const DEV_FALLBACK = "cindow-dev-only-insecure-auth-secret";

let warned = false;

function configuredSecret(): string | null {
  const value = process.env.AUTH_SECRET;
  return value && value.trim().length > 0 ? value : null;
}

function warnDevFallback(): void {
  if (warned) return;
  warned = true;
  console.warn(
    [
      "========================================================",
      "[警告] AUTH_SECRET 未配置，正在使用固定开发密钥。",
      "       仅限本地开发；生产环境会直接拒绝启动。",
      "       生成方式：openssl rand -base64 32",
      "========================================================",
    ].join("\n"),
  );
}

/** 需要签名能力时调用；生产缺值直接抛错 */
export function authSecret(): Buffer {
  const secret = configuredSecret();
  if (secret) return Buffer.from(secret, "utf8");
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET 未配置：无法签发 MFA 挑战或哈希恢复码");
  }
  warnDevFallback();
  return Buffer.from(DEV_FALLBACK, "utf8");
}

/** 启动期自检：生产缺值直接抛错阻止启动，开发环境打警告后继续 */
export function assertAuthSecretConfigured(): void {
  if (configuredSecret()) return;

  if (process.env.NODE_ENV === "production") {
    const message =
      "AUTH_SECRET 未配置。生产环境必须设置该变量（openssl rand -base64 32），否则 MFA 登录与恢复码无法工作，已拒绝启动。";
    console.error(`[startup] ${message}`);
    throw new Error(message);
  }

  warnDevFallback();
}
