import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { proxy } from "@/proxy";

/**
 * X-Request-Id 的透传/生成规则：
 * - 入站合法 id 原样回写
 * - 没带就生成一个
 * - 非法 id（空格、换行、超长）丢弃并重新生成，避免日志注入
 */

const originalLogLevel = process.env.LOG_LEVEL;
const VALID_ID = /^[A-Za-z0-9._:@+-]{1,128}$/;

beforeAll(() => {
  // 中间件每条请求都会打日志，测试里调高门槛避免刷屏
  process.env.LOG_LEVEL = "error";
});

afterAll(() => {
  if (originalLogLevel === undefined) delete process.env.LOG_LEVEL;
  else process.env.LOG_LEVEL = originalLogLevel;
});

describe("proxy X-Request-Id", () => {
  it("没有入站 id 时生成并写入响应头", () => {
    const response = proxy(new NextRequest("http://localhost/healthz"));
    const requestId = response.headers.get("x-request-id");

    expect(requestId).toBeTruthy();
    expect(requestId).toMatch(VALID_ID);
  });

  it("入站合法 id 原样透传", () => {
    const response = proxy(
      new NextRequest("http://localhost/healthz", {
        headers: { "x-request-id": "trace-abc-123" },
      }),
    );

    expect(response.headers.get("x-request-id")).toBe("trace-abc-123");
  });

  it("非法 id 被丢弃并重新生成", () => {
    const response = proxy(
      new NextRequest("http://localhost/healthz", {
        headers: { "x-request-id": "bad id!<script>" },
      }),
    );
    const requestId = response.headers.get("x-request-id");

    expect(requestId).not.toBe("bad id!<script>");
    expect(requestId).toMatch(VALID_ID);
  });

  it("超长 id 不被接受", () => {
    const response = proxy(
      new NextRequest("http://localhost/healthz", {
        headers: { "x-request-id": "a".repeat(200) },
      }),
    );
    const requestId = response.headers.get("x-request-id");

    expect(requestId).not.toBe("a".repeat(200));
    expect(requestId).toMatch(VALID_ID);
  });
});
