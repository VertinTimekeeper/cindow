/**
 * 注册已关闭：账号只能由管理员通过 scripts/admin-recover-user.ts 创建。
 * 保留这个 Route Handler 占位，避免旧客户端拿到 405 或落到其他路由。
 */
export async function POST() {
  return new Response(null, { status: 404 });
}
