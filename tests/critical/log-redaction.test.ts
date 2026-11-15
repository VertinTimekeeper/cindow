import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * 结构化日志的合同：
 * - 生产/显式 json 模式下必须是单行 JSON
 * - 固定带 ts、level、msg；请求日志还要有 requestId / method / route / status / durationMs
 * - 密码、cookie、token、恢复码等敏感字段只能出现 [REDACTED]
 */

const originalEnv = {
  LOG_FORMAT: process.env.LOG_FORMAT,
  LOG_LEVEL: process.env.LOG_LEVEL,
  NODE_ENV: process.env.NODE_ENV,
};

const { logger, runWithLogContext, logAccess } = await import("@/lib/log");
const { redact, formatLogLine, buildLogRecord } = await import("@/lib/log-format");

function captureConsole(method: "log" | "error" = "log"): string[] {
  const lines: string[] = [];
  vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
    lines.push(args.map((arg) => (typeof arg === "string" ? arg : String(arg))).join(" "));
  });
  return lines;
}

beforeAll(() => {
  const env = process.env as Record<string, string | undefined>;
  env.LOG_FORMAT = "json";
  env.LOG_LEVEL = "debug";
  env.NODE_ENV = "production";
});

afterAll(() => {
  const env = process.env as Record<string, string | undefined>;
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
});

describe("日志脱敏", () => {
  it("敏感字段整值替换，普通字段保留", () => {
    const safe = redact({
      password: "p@ssw0rd",
      cookie: "cindow_session=abc123",
      token: "tok_live_123",
      recoveryCode: "AAAA-BBBB-CCCC",
      authorization: "Bearer xyz",
      nested: { recoveryCodes: ["a", "b"], userId: "user-1" },
      userId: "user-1",
    }) as Record<string, unknown>;

    expect(safe.password).toBe("[REDACTED]");
    expect(safe.cookie).toBe("[REDACTED]");
    expect(safe.token).toBe("[REDACTED]");
    expect(safe.recoveryCode).toBe("[REDACTED]");
    expect(safe.authorization).toBe("[REDACTED]");
    expect(safe.userId).toBe("user-1");
    expect(safe.nested).toEqual({ recoveryCodes: "[REDACTED]", userId: "user-1" });

    const serialized = JSON.stringify(safe);
    expect(serialized).not.toContain("p@ssw0rd");
    expect(serialized).not.toContain("cindow_session=abc123");
    expect(serialized).not.toContain("tok_live_123");
    expect(serialized).not.toContain("AAAA-BBBB-CCCC");
  });

  it("拼进 message 的 key=value 也会被脱敏", () => {
    const safe = redact({ note: "login failed password=hunter2&user=bob" }) as {
      note: string;
    };
    expect(safe.note).toContain("password=[REDACTED]");
    expect(safe.note).not.toContain("hunter2");
  });
});

describe("日志格式与 requestId 传播", () => {
  it("JSON 行包含 ts/level/msg，且是合法 JSON", () => {
    const line = formatLogLine("warn", "demo", { ok: false });
    const record = JSON.parse(line) as Record<string, unknown>;

    expect(record.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(record.level).toBe("warn");
    expect(record.msg).toBe("demo");
    expect(record.ok).toBe(false);
  });

  it("runWithLogContext 让同请求的日志自动带 requestId", () => {
    const lines = captureConsole();
    runWithLogContext({ requestId: "req-ctx-1", userId: "user-9" }, () => {
      logger.info("inside.context");
    });

    expect(lines).toHaveLength(1);
    const record = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(record.requestId).toBe("req-ctx-1");
    expect(record.userId).toBe("user-9");
  });

  it("logAccess 输出访问日志合同字段（5xx 走 stderr）", () => {
    // log-format.ts 的合同：error 级别写 stderr，其余级别写 stdout
    const lines = captureConsole("error");
    logAccess({
      requestId: "req-healthz-1",
      method: "GET",
      route: "/healthz",
      status: 500,
      durationMs: 42,
      userId: null,
      clientIp: "127.0.0.1",
    });

    expect(lines).toHaveLength(1);
    const record = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(record).toMatchObject({
      level: "error",
      msg: "http.request",
      requestId: "req-healthz-1",
      method: "GET",
      route: "/healthz",
      status: 500,
      durationMs: 42,
      clientIp: "127.0.0.1",
    });
    expect(record.ts).toBeTruthy();
  });

  it("调用方不能覆盖 ts/level/msg 这三个固定字段", () => {
    const record = buildLogRecord("info", "fixed", { level: "error", msg: "hijack", ts: "x" });
    expect(record.level).toBe("info");
    expect(record.msg).toBe("fixed");
    expect(record.ts).not.toBe("x");
  });
});
