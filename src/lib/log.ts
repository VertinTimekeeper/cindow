import { AsyncLocalStorage } from "node:async_hooks";
import { logEvent, type LogFields, type LogLevel } from "./log-format";

/**
 * Node 侧结构化日志入口。
 *
 * requestId 通过 AsyncLocalStorage 传播：同一请求内任何一处 logger.info/warn/error
 * 都会自动带上 requestId，不用逐层传参。路由入口只需：
 *
 *   runWithLogContext({ requestId }, () => handler())
 *
 * 或直接把 requestId 交给 logAccess（/healthz 就是后者）。
 */

export type LogContext = {
  requestId?: string;
  userId?: string | null;
};

const storage = new AsyncLocalStorage<LogContext>();

export function runWithLogContext<T>(context: LogContext, fn: () => T): T {
  return storage.run({ ...storage.getStore(), ...context }, fn);
}

export function currentLogContext(): LogContext | undefined {
  return storage.getStore();
}

/**
 * 鉴权层解析出登录用户后调用一次，同一请求后续日志（含完成日志）自动带 userId。
 * 不在请求上下文里时静默无操作，Server Component / 脚本调用也能复用。
 */
export function noteLogUserId(userId: string | null | undefined): void {
  const context = storage.getStore();
  if (context) context.userId = userId ?? null;
}

function emit(
  level: LogLevel,
  msg: string,
  base: LogFields,
  fields: LogFields | undefined,
): void {
  const context = storage.getStore();
  const merged: LogFields = { ...base, ...context, ...fields };
  // 上下文里有 requestId 时即便调用方没传也补上
  if (merged.requestId === undefined && context?.requestId) {
    merged.requestId = context.requestId;
  }
  logEvent(level, msg, merged);
}

export type Logger = {
  child: (extra: LogFields) => Logger;
  debug: (msg: string, fields?: LogFields) => void;
  info: (msg: string, fields?: LogFields) => void;
  warn: (msg: string, fields?: LogFields) => void;
  error: (msg: string, fields?: LogFields) => void;
};

export function createLogger(base: LogFields = {}): Logger {
  return {
    child(extra) {
      return createLogger({ ...base, ...extra });
    },
    debug(msg, fields) {
      emit("debug", msg, base, fields);
    },
    info(msg, fields) {
      emit("info", msg, base, fields);
    },
    warn(msg, fields) {
      emit("warn", msg, base, fields);
    },
    error(msg, fields) {
      emit("error", msg, base, fields);
    },
  };
}

export const logger = createLogger();

export type AccessLogFields = {
  requestId: string;
  method: string;
  route: string;
  status: number;
  durationMs: number;
  userId?: string | null;
  clientIp?: string | null;
  /** 仅在 handler 抛错时传入；开发格式会带堆栈，生产只留 name/message */
  error?: unknown;
};

/**
 * 请求完成日志：字段固定为排障合同（timestamp/level/requestId/method/route/status/durationMs）。
 * 级别跟随状态码：5xx → error，4xx → warn，其余 → info。
 */
export function logAccess(fields: AccessLogFields): void {
  if (fields.status >= 500) logger.error("http.request", fields);
  else if (fields.status >= 400) logger.warn("http.request", fields);
  else logger.info("http.request", fields);
}

/** 从反向代理头里取客户端地址；本机直连时退回 x-real-ip */
export function clientIpFromHeaders(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headers.get("x-real-ip");
}
