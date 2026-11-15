import { NextResponse, type NextRequest } from "next/server";
import { logEvent } from "@/lib/log-format";
import { REQUEST_ID_COOKIE, REQUEST_ID_HEADER, resolveRequestId } from "@/lib/log-request-id";

/**
 * 每个页面请求生成一次性 nonce，并把带 nonce 的 CSP 写进请求头。
 * Next 会读取请求头里的 CSP，给自己的脚本标签加上同一个 nonce；
 * 只设 x-nonce 而不设请求头 CSP 不会生效，会导致脚本被拦、页面白屏。
 *
 * 注意：这里用 crypto.getRandomValues + btoa，Node 与 Edge 运行时都可用。
 */
function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/** 会话 cookie 名必须与 src/lib/auth.ts 里的 SESSION_COOKIE 一致 */
const SESSION_COOKIE = "cindow_session";

/** 只对登录用户开放、且必须在页面开始渲染前判空的路径（精确匹配） */
const LOGIN_REQUIRED_PAGES = new Set(["/", "/rss"]);

/**
 * X-Request-Id：
 * - 入站合法就透传，没有就生成
 * - 同时写回请求头（供 Server Component / Route Handler 用 headers() 读取）
 *   与响应头（供调用方排障）
 * - Proxy 这一层只记「收到请求」；带状态码与耗时的完成日志由路由侧的 logAccess 记录
 *   （proxy 看不到下游 handler 的最终状态码，不伪造 200）
 */
export function proxy(request: NextRequest) {
  const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
  const route = request.nextUrl.pathname;
  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip");

  // 未登录访问登录可见页面时，在渲染开始前直接 307。
  // 交给页面里的 redirect() 会发生在 loading.tsx 的 Suspense 边界之后：
  // 响应头已经以 200 发出，只能退化成 meta refresh，状态码就不再是 307。
  if (LOGIN_REQUIRED_PAGES.has(route) && !request.cookies.get(SESSION_COOKIE)?.value) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    loginUrl.searchParams.set("next", `${route}${request.nextUrl.search}`);

    const redirectResponse = NextResponse.redirect(loginUrl, 307);
    redirectResponse.headers.set(REQUEST_ID_HEADER, requestId);
    logEvent("info", "http.request", {
      requestId,
      method: request.method,
      route,
      phase: "middleware",
      clientIp,
      redirectTo: "/login",
    });
    return redirectResponse;
  }

  const nonce = generateNonce();

  const csp = [
    "default-src 'self'",
    // strict-dynamic 让 nonce 加载的脚本可以再动态加载自己的依赖，去掉 unsafe-inline
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    // Next 与 Tailwind 仍会注入少量内联样式，去掉 unsafe-inline 会破坏样式加载
    "style-src 'self' 'unsafe-inline'",
    // 站内封面走 /media 签名路由；RSS 分区会直连 B 站图床，只放行 hdslb 域
    "img-src 'self' data: blob: https://*.hdslb.com",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "object-src 'none'",
    // RSS 条目详情页内嵌 B 站官方播放器；只放行播放器域名，其它 frame 仍被 default-src 拦
    "frame-src 'self' https://player.bilibili.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.set(REQUEST_ID_HEADER, requestId);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set(REQUEST_ID_HEADER, requestId);

  // 静态资源与媒体流不逐条打请求日志：视频 Range 请求会把 stdout 刷满
  if (!route.startsWith("/_next/") && !route.startsWith("/media/")) {
    // 客户端错误边界只能读 cookie，用它把崩溃页面和这条请求的日志对上；
    // 媒体流每个 Range 都写一次没有意义，跳过
    response.cookies.set(REQUEST_ID_COOKIE, requestId, {
      httpOnly: false,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
      path: "/",
      maxAge: 60 * 60,
    });

    logEvent("info", "http.request", {
      requestId,
      method: request.method,
      route,
      phase: "middleware",
      clientIp,
    });
  }

  return response;
}

export const config = {
  // 文档页、API、媒体与健康检查都要 request id；仍跳过纯静态资源，避免无谓开销
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
