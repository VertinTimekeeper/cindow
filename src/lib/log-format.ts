/**
 * 结构化日志的公共核心。
 *
 * 这个文件必须能在 Edge 运行时（middleware）与 Node 运行时（route / worker）里共用，
 * 所以不引 node:async_hooks、node:fs 等 Node 专属模块。
 * 需要 requestId 上下文时用 ./log 里的 runWithLogContext。
 *
 * 输出口径：
 * - 生产（NODE_ENV=production）或显式 LOG_FORMAT=json → 单行 JSON
 * - 开发默认人读格式；LOG_FORMAT=pretty 可强制人读，LOG_FORMAT=json 可强制 JSON
 * - 级别由 LOG_LEVEL 控制（debug | info | warn | error），生产默认 info，开发默认 debug
 * - 敏感字段（密码、cookie、token、恢复码等）一律替换为 [REDACTED]，不落原文
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const REDACTED = "[REDACTED]";

/** 字段名命中即整值脱敏；宁可多脱一点，也不让密码/恢复码进日志 */
const SENSITIVE_KEY =
  /(pass(word|wd)?|pwd|cookie|authorization|token|secret|recovery|totp|session|csrf|api[-_]?key|signature|(^|[_-])sig($|[_-]))/i;

/** 字符串里的 key=value / key: value 形式也要抹掉，覆盖调用方把敏感串拼进 message 的情况 */
const INLINE_SECRET =
  /((?:password|passwd|pwd|token|secret|cookie|set-cookie|authorization|recovery[_-]?code|signature|sig)\s*[:=]\s*)([^\s,;&"'}]+)/gi;

export function isJsonMode(): boolean {
  const format = (process.env.LOG_FORMAT ?? "").toLowerCase();
  if (format === "json") return true;
  if (format === "pretty" || format === "text") return false;
  return process.env.NODE_ENV === "production";
}

export function isLevelEnabled(level: LogLevel): boolean {
  const configured = (process.env.LOG_LEVEL ?? "").toLowerCase();
  const fallback = isJsonMode() ? LEVEL_WEIGHT.info : LEVEL_WEIGHT.debug;
  const min = LEVEL_WEIGHT[configured as LogLevel] ?? fallback;
  return LEVEL_WEIGHT[level] >= min;
}

function redactString(value: string): string {
  return value.replace(INLINE_SECRET, (_match, prefix: string) => `${prefix}${REDACTED}`);
}

function serializeError(error: Error): Record<string, unknown> {
  const record: Record<string, unknown> = {
    name: error.name,
    message: redactString(error.message),
  };
  // 生产不落堆栈：堆栈里可能带路径、查询串等环境细节
  if (!isJsonMode() && error.stack) record.stack = redactString(error.stack);
  return record;
}

/** 递归脱敏；循环引用靠深度上限截断，不会把进程打挂 */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[TRUNCATED]";
  if (typeof value === "string") return redactString(value);
  if (value instanceof Error) return serializeError(value);
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      output[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(item, depth + 1);
    }
    return output;
  }
  return value;
}

export type LogFields = Record<string, unknown>;

/** 固定字段顺序：ts、level、msg 在前，其余字段随后；调用方传的 ts/level/msg 不允许覆盖 */
export function buildLogRecord(level: LogLevel, msg: string, fields: LogFields = {}): LogFields {
  const record: LogFields = { ts: new Date().toISOString(), level, msg };
  const safeFields = redact(fields) as LogFields;
  for (const [key, value] of Object.entries(safeFields)) {
    if (!(key in record)) record[key] = value;
  }
  return record;
}

/** 一行日志：JSON 模式返回 JSON 字符串，开发模式返回人读字符串 */
export function formatLogLine(level: LogLevel, msg: string, fields: LogFields = {}): string {
  const record = buildLogRecord(level, msg, fields);
  if (isJsonMode()) return JSON.stringify(record);

  const { ts, level: _level, msg: _msg, requestId, ...rest } = record;
  const rid = typeof requestId === "string" ? ` [${requestId}]` : "";
  const extra = Object.keys(rest).length > 0 ? ` ${JSON.stringify(rest)}` : "";
  return `${ts} ${level.toUpperCase().padEnd(5)}${rid} ${msg}${extra}`;
}

/** error 走 stderr，其余走 stdout；容器里两者都由 Docker 收集 */
export function writeLogLine(level: LogLevel, line: string): void {
  if (level === "error") console.error(line);
  else console.log(line);
}

/** Edge/Node 都能用的最小入口；Node 侧建议用 ./log 的 createLogger 以获得 requestId 上下文 */
export function logEvent(level: LogLevel, msg: string, fields: LogFields = {}): void {
  if (!isLevelEnabled(level)) return;
  writeLogLine(level, formatLogLine(level, msg, fields));
}
