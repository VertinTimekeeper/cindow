import { describe, expect, it } from "vitest";
import { readJson } from "@/lib/http";

/** JSON 请求体上限：所有 POST 路由共用 readJson，超大 body 必须被拒绝而不是整段读入内存 */
describe("readJson 请求体上限", () => {
  it("正常 JSON 可以解析", async () => {
    const req = new Request("http://localhost/api/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "ok", count: 2 }),
    });
    await expect(readJson(req)).resolves.toEqual({ title: "ok", count: 2 });
  });

  it("超过 1 MiB 的 JSON 返回 null", async () => {
    const req = new Request("http://localhost/api/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payload: "x".repeat(1024 * 1024 + 1) }),
    });
    await expect(readJson(req)).resolves.toBeNull();
  });

  it("非法 JSON 返回 null", async () => {
    const req = new Request("http://localhost/api/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-json",
    });
    await expect(readJson(req)).resolves.toBeNull();
  });
});
