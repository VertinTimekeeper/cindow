import {
  clientIpFromHeaders,
  currentLogContext,
  logAccess,
  logger,
  runWithLogContext,
} from "./log";
import { REQUEST_ID_HEADER, resolveRequestId } from "./log-request-id";

/**
 * Route Handler 的出口统一包装：一个地方负责
 * 1. 取 requestId（入站合法就透传，否则生成）并放进 AsyncLocalStorage，
 *    让 handler 内部任意 logger 自动带上同一个 id；
 * 2. 把 requestId 写回响应头；
 * 3. 记录完成日志（status / durationMs / userId），4xx→warn、5xx→error。
 *
 * 只旁路记录，不改响应体，也不改状态码：handler 抛错时记一条 500 后原样抛出，
 * 交给 Next 的默认错误处理。
 *
 * 用法（保持原函数体不动，只把导出交给包装器）：
 *   async function handleGet(req: Request) { ... }
 *   export const GET = withRouteLog("/api/example", handleGet);
 */

export type RouteHandler<C = unknown> = (
  request: Request,
  context: C,
) => Response | Promise<Response>;

/** 把 requestId 补到响应头；响应头只读（极少见）时降级为一条 debug 日志，不影响请求 */
export function attachRequestId(response: Response, requestId: string): Response {
  try {
    response.headers.set(REQUEST_ID_HEADER, requestId);
  } catch {
    logger.debug("http.requestId.header_skipped", { requestId });
  }
  return response;
}

export function withRouteLog<C = unknown>(route: string, handler: RouteHandler<C>) {
  // request / context 声明为可选：Next 调用 Route Handler 时总会传，但测试里会直接
  // 无参调用导出的 handler，不能让包装器改变这些调用点的类型。
  return async (request?: Request, context?: C): Promise<Response> => {
    const startedAt = Date.now();
    const requestId = resolveRequestId(request?.headers.get(REQUEST_ID_HEADER));
    const method = (request?.method ?? "GET").toUpperCase();
    const clientIp = request ? clientIpFromHeaders(request.headers) : null;

    return runWithLogContext({ requestId }, async () => {
      try {
        const response = await handler(request as Request, context as C);
        logAccess({
          requestId,
          method,
          route,
          status: response.status,
          durationMs: Date.now() - startedAt,
          userId: currentLogContext()?.userId ?? null,
          clientIp,
        });
        return attachRequestId(response, requestId);
      } catch (error) {
        // 不吞异常：记录后原样抛出，响应体与状态码仍由 Next 决定
        logAccess({
          requestId,
          method,
          route,
          status: 500,
          durationMs: Date.now() - startedAt,
          userId: currentLogContext()?.userId ?? null,
          clientIp,
          error,
        });
        throw error;
      }
    });
  };
}
