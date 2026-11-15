/**
 * 上线前 HTTP 契约探针（不需要浏览器，也不依赖 Caddy）：把台账里「代码已具备、未实测」
 * 的几条验收固化成自动化断言，部署前后都能用同一套命令复跑。
 *
 * 覆盖（对应 docs/build-checklist.md L 组）：
 * - L3 注册接口关闭：POST /api/auth/register → 404 且空体
 * - L4 会话 Cookie 四标志：HttpOnly / Secure / SameSite=Lax / Path=/
 * - L5 媒体签名：无签名 403 + X-Cindow-Auth: INVALID + no-store；有效签名 Range 206；越界 416
 * - L7 CSP：含 nonce 与 strict-dynamic，script-src 不含 'unsafe-inline'，两次请求 nonce 不同
 *
 * 不覆盖：L6（429 由 Caddy 限流产生，本机 next start 没有 Caddy）、
 * L7 的 X-Robots-Tag（同样由 Caddy 下发）。
 */
import { createHmac } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export const name = "08-http-contract-probe";
export const title = "上线前 HTTP 契约：注册 404 / Cookie 标志 / 媒体签名 / CSP";

const COOKIE_FLAGS = [/HttpOnly/i, /Secure/i, /SameSite=Lax/i, /Path=\//i];
const MEDIA_BYTES = Buffer.alloc(4096, 0x61);

function sign(mediaKey, expires, version, key) {
  return createHmac("sha256", key).update(`${mediaKey}:${expires}:${version}`).digest("base64url");
}

export async function run(ctx) {
  const { baseUrl, fixture, assert, appDir } = ctx;

  // ---- L3 注册接口 404 且空体 ----
  const register = await fetch(new URL("/api/auth/register", baseUrl), {
    method: "POST",
    redirect: "manual",
  });
  const registerBody = await register.text();
  assert.equal(register.status, 404, "L3：注册接口应返回 404");
  assert.equal(registerBody, "", "L3：注册接口响应体应为空");

  // ---- L4 会话 Cookie 四标志 ----
  const viewer = await fixture.createUser("viewer");
  const login = await fetch(new URL("/api/auth/login", baseUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: viewer.username, password: viewer.password }),
  });
  assert.equal(login.status, 200, "L4：测试账号应能登录");
  const setCookies =
    typeof login.headers.getSetCookie === "function" ? login.headers.getSetCookie() : [];
  const sessionCookie = setCookies.find((cookie) => cookie.startsWith("cindow_session="));
  assert.ok(Boolean(sessionCookie), "L4：登录响应应下发 cindow_session");
  for (const pattern of COOKIE_FLAGS) {
    assert.ok(pattern.test(sessionCookie), `L4：会话 Cookie 缺少 ${pattern}（实际：${sessionCookie}）`);
  }
  assert.ok(/Max-Age=\d+/i.test(sessionCookie), "L4：会话 Cookie 应带 Max-Age（30 天滑动续期）");

  // ---- L7 CSP nonce / strict-dynamic，且两次不同 ----
  const cspOf = async () => {
    const response = await fetch(new URL("/login", baseUrl), { redirect: "manual" });
    assert.equal(response.status, 200, "L7：/login 应返回 200");
    const csp = response.headers.get("content-security-policy") ?? "";
    assert.includes(csp, "'strict-dynamic'", "L7：CSP 的 script-src 应含 strict-dynamic");
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    assert.ok(Boolean(nonce), "L7：CSP 应含 nonce");
    const scriptSrc = /(?:^|;)\s*script-src([^;]*)/.exec(csp)?.[1] ?? "";
    assert.ok(
      !scriptSrc.includes("'unsafe-inline'"),
      `L7：script-src 不应包含 'unsafe-inline'（实际：${scriptSrc.trim()}）`,
    );
    return nonce;
  };
  const firstNonce = await cspOf();
  const secondNonce = await cspOf();
  assert.ok(firstNonce !== secondNonce, "L7：两次请求的 CSP nonce 应不同");

  // ---- L5 媒体签名 ----
  const signingKey = process.env.MEDIA_SIGNING_KEY_PRIMARY?.trim();
  assert.ok(Boolean(signingKey), "L5：需要 MEDIA_SIGNING_KEY_PRIMARY 才能构造有效签名");

  // 造一条自己的临时视频，并把媒体文件写进独立构建目录的 MEDIA_ROOT，避免依赖种子数据
  const video = await fixture.createVideo({ author: viewer, title: `[E2E] 媒体签名 ${fixture.runId}` });
  const mediaRoot = path.resolve(appDir, process.env.MEDIA_ROOT || "./storage/media");
  const mediaDir = path.join(mediaRoot, video.id);
  await mkdir(mediaDir, { recursive: true });
  await writeFile(path.join(mediaDir, "clip-720.mp4"), MEDIA_BYTES);

  try {
    const mediaPath = `/media/${video.id}/clip-720.mp4`;

    const unsigned = await fetch(new URL(mediaPath, baseUrl), { redirect: "manual" });
    assert.equal(unsigned.status, 403, "L5：无签名请求应返回 403");
    assert.equal(unsigned.headers.get("x-cindow-auth"), "INVALID", "L5：无签名应标记 INVALID");
    assert.includes(
      unsigned.headers.get("cache-control") ?? "",
      "no-store",
      "L5：403 必须 no-store，避免错误缓存",
    );

    const expires = Math.floor(Date.now() / 1000) + 300;
    const sig = sign(video.id, expires, "0", signingKey);

    const ranged = await fetch(
      new URL(`${mediaPath}?expires=${expires}&sig=${encodeURIComponent(sig)}`, baseUrl),
      { headers: { Range: "bytes=0-99" }, redirect: "manual" },
    );
    assert.equal(ranged.status, 206, "L5：有效签名 + Range 应返回 206");
    assert.equal(
      ranged.headers.get("content-range"),
      `bytes 0-99/${MEDIA_BYTES.length}`,
      "L5：206 的 Content-Range 应精确",
    );

    const beyond = await fetch(
      new URL(`${mediaPath}?expires=${expires}&sig=${encodeURIComponent(sig)}`, baseUrl),
      { headers: { Range: `bytes=${MEDIA_BYTES.length}-` }, redirect: "manual" },
    );
    assert.equal(beyond.status, 416, "L5：越界 Range 应返回 416");
    assert.equal(
      beyond.headers.get("content-range"),
      `bytes */${MEDIA_BYTES.length}`,
      "L5：416 的 Content-Range 应为 bytes */size",
    );
  } finally {
    await rm(mediaDir, { recursive: true, force: true }).catch(() => {});
  }
}
