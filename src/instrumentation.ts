/**
 * 启动期自检。
 *
 * AUTH_SECRET 是 MFA 挑战签名与恢复码哈希的唯一密钥：缺值时过去只会在「MFA 用户登录」
 * 那一刻 500，部署方往往要等到线上出事才发现。这里在服务启动时直接校验，
 * 生产环境缺值让进程起不来并打印原因；开发环境回退固定开发密钥并打一次显著警告。
 */
export async function register() {
  // instrumentation 也会在 edge 运行时被加载；密钥只在 nodejs 侧使用
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { assertAuthSecretConfigured } = await import("./lib/auth-secret");
  try {
    assertAuthSecretConfigured();
  } catch (error) {
    // 只抛错的话 Next 会「保持进程存活但拒绝提供服务」，容器看起来是 Up，实际全 500。
    // 这里直接退出，让 Docker 的重启策略与健康检查能立刻暴露问题。
    console.error("[startup] 启动自检失败，进程退出：", error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
