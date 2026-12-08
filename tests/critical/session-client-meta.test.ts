import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { describeUserAgent } from "@/lib/session-device";
import { seedUser, startTempDatabase, type TempDb } from "./helpers/temp-db";

/**
 * 会话设备信息契约：
 * 1. User-Agent → 设备标签的纯函数识别；
 * 2. 真实 PostgreSQL 临时库上，登录签发会话时确实写入 userAgent / ip，
 *    取不到请求头时写 null 而不是抛错。
 *
 * 防的回归：
 * - 只加列没写入：设备列表永远显示「未知设备」；
 * - 在无请求上下文（脚本/测试）调用 createSession 时 headers() 抛错，登录整体失败；
 * - 异常长的头不截断，把会话行撑大。
 */

const request = vi.hoisted(() => ({
  headers: new Headers(),
  cookies: new Map<string, string>(),
}));

vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({
    get: (name: string) =>
      request.cookies.has(name) ? { name, value: request.cookies.get(name)! } : undefined,
    set: (name: string, value: string) => {
      request.cookies.set(name, value);
    },
    delete: (name: string) => {
      request.cookies.delete(name);
    },
  }),
}));

describe("describeUserAgent", () => {
  it("识别常见浏览器与系统组合", () => {
    expect(
      describeUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
      ),
    ).toBe("Chrome · Windows");
    expect(
      describeUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("Safari · iPhone");
    expect(
      describeUserAgent(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
      ),
    ).toBe("Chrome · Android");
  });

  it("Edge 不会被认成 Chrome（UA 里同时含 Chrome 字样）", () => {
    expect(
      describeUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0",
      ),
    ).toBe("Edge · Windows");
  });

  it("空或无法识别的 UA 回落为「未知设备」", () => {
    expect(describeUserAgent(null)).toBe("未知设备");
    expect(describeUserAgent("   ")).toBe("未知设备");
    expect(describeUserAgent("curl/8.0")).toBe("未知设备");
  });
});

const started = await startTempDatabase("cindow_session_meta");
if (!started.ok) console.warn(`[session-meta] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;
const auth = db ? await import("@/lib/auth") : null;

afterAll(async () => {
  await db?.drop();
});

beforeEach(() => {
  request.headers = new Headers();
  request.cookies.clear();
});

describe.skipIf(!db)("createSession 记录设备信息", () => {
  it("写入 User-Agent 与 x-forwarded-for 的第一个地址", async () => {
    const user = await seedUser(prisma!);
    request.headers = new Headers({
      "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36",
      "x-forwarded-for": "203.0.113.9, 10.0.0.1",
    });

    const token = await auth!.createSession(user.id);
    const row = await prisma!.session.findUniqueOrThrow({ where: { id: token } });

    expect(row.userAgent).toContain("Chrome/120");
    // 只取代理链第一跳，不能把整串写进列里
    expect(row.ip).toBe("203.0.113.9");
  });

  it("没有 x-forwarded-for 时退回 x-real-ip", async () => {
    const user = await seedUser(prisma!);
    request.headers = new Headers({ "user-agent": "curl/8.0", "x-real-ip": "198.51.100.7" });

    const token = await auth!.createSession(user.id);
    const row = await prisma!.session.findUniqueOrThrow({ where: { id: token } });

    expect(row.ip).toBe("198.51.100.7");
  });

  it("没有请求头时写 null，不影响登录", async () => {
    const user = await seedUser(prisma!);

    const token = await auth!.createSession(user.id);
    const row = await prisma!.session.findUniqueOrThrow({ where: { id: token } });

    expect(row.userAgent).toBeNull();
    expect(row.ip).toBeNull();
  });

  it("超长 User-Agent 截断到 512 字符", async () => {
    const user = await seedUser(prisma!);
    request.headers = new Headers({ "user-agent": "a".repeat(600) });

    const token = await auth!.createSession(user.id);
    const row = await prisma!.session.findUniqueOrThrow({ where: { id: token } });

    expect(row.userAgent).toHaveLength(512);
  });
});
