/**
 * X-Request-Id 的口径集中在这里，Edge（middleware）与 Node 共用。
 *
 * - 入站带了合法 id 就原样透传，便于跨服务/网关串联同一条链路
 * - 没带或带了非法值（超长、含空格/换行/控制字符）就重新生成
 * - 只允许可见的安全字符，避免把不可信内容写进响应头与日志（日志注入）
 */

export const REQUEST_ID_HEADER = "x-request-id";

/**
 * 同一次请求的 requestId 也写进这个非 HttpOnly cookie。
 * 客户端错误边界（app/error.tsx、app/global-error.tsx）读不到响应头，
 * 只能靠 cookie 把「页面崩溃时那一次请求」和日志对上。
 * 值本身就是随机 id，不含任何用户信息。
 */
export const REQUEST_ID_COOKIE = "cindow_request_id";

/** 1-128 位；允许 UUID、W3C traceparent 的 trace-id、常见网关的十六进制串 */
const VALID_REQUEST_ID = /^[A-Za-z0-9._:@+-]{1,128}$/;

export function generateRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // 理论上走不到：Node 19+ 与 Edge 都有 crypto.randomUUID；保留兜底避免老运行时崩
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let id = "";
  for (const byte of bytes) id += byte.toString(16).padStart(2, "0");
  return id;
}

export function resolveRequestId(incoming: string | null | undefined): string {
  const candidate = incoming?.trim() ?? "";
  return VALID_REQUEST_ID.test(candidate) ? candidate : generateRequestId();
}
