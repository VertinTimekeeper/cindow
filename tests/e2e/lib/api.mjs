/**
 * 测试用的 HTTP 会话工具：从 Node 侧登录拿 Cookie，再用它调接口造前置条件。
 * 浏览器侧只负责「点按与断言」，需要跨账号制造事件（点赞、回复）时走这里。
 */

export function parseSessionCookie(setCookies) {
  const raw = (setCookies ?? []).find((cookie) => cookie.startsWith("cindow_session="));
  if (!raw) return null;
  return raw.split(";")[0].slice("cindow_session=".length);
}

/** 登录并返回带 Cookie 的 fetch；失败时把状态码与响应体一起抛出 */
export async function apiLogin(baseUrl, account, password) {
  const response = await fetch(new URL("/api/auth/login", baseUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account, password }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`API 登录失败 ${response.status}：${text.slice(0, 300)}`);
  }
  const setCookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  const token = parseSessionCookie(setCookies);
  if (!token) throw new Error("API 登录成功但没有拿到 cindow_session");
  if (text.includes("mfaRequired")) throw new Error("临时账号不应开启两步验证");

  const cookie = `cindow_session=${token}`;
  const request = (pathname, options = {}) =>
    fetch(new URL(pathname, baseUrl), {
      ...options,
      headers: { ...(options.headers ?? {}), cookie },
    });

  return { token, cookie, fetch: request };
}

export async function jsonOrThrow(response, label) {
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    throw new Error(`${label} 失败 ${response.status}：${text.slice(0, 300)}`);
  }
  return body;
}
