/**
 * 密码规则：与登录页 minLength、登录接口 72 字符截断上限保持一致。
 * 单独放一个无 Next.js 依赖的模块，服务器脚本（scripts/admin-create-user.ts）也能复用。
 */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;

export function validateNewPassword(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `新密码至少 ${PASSWORD_MIN_LENGTH} 位`;
  if (password.length > PASSWORD_MAX_LENGTH) return `新密码不能超过 ${PASSWORD_MAX_LENGTH} 位`;
  return null;
}
