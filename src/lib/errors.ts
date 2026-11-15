/** 全站 API 错误体统一为 { error: { code, message } } */

export type ApiErrorBody = { error: { code: string; message: string } };

export function apiError(
  status: number,
  code: string,
  message: string,
  headers?: HeadersInit,
): Response {
  return Response.json({ error: { code, message } } satisfies ApiErrorBody, { status, headers });
}

type PrismaLikeError = { code?: string; meta?: { target?: unknown } };

/**
 * 把 Prisma 已知错误翻成统一响应；无法识别时返回 null，由调用方继续抛出。
 * P2002（唯一约束冲突）→ 409；target 含 email 时用 EMAIL_EXISTS，其余用 DUPLICATE_ENTRY。
 */
export function fromPrismaError(error: unknown): Response | null {
  const err = error as PrismaLikeError;
  if (err?.code !== "P2002") return null;

  const target = err.meta?.target;
  const fields = Array.isArray(target)
    ? target.map(String)
    : typeof target === "string"
      ? [target]
      : [];

  if (fields.some((field) => field.toLowerCase().includes("email"))) {
    return apiError(409, "EMAIL_EXISTS", "该邮箱已注册");
  }
  return apiError(409, "DUPLICATE_ENTRY", "记录已存在");
}

/** 前端读取错误文案：兼容新结构，也保留对旧字符串错误体的兼容 */
export function apiErrorMessage(payload: unknown, fallback: string): string {
  const error = (payload as { error?: unknown } | null)?.error;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return fallback;
}
