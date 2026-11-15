/**
 * Cindow 的保守型 Service Worker。
 *
 * 只缓存带内容哈希的 Next 静态产物（/_next/static/**）。
 * 明确不缓存：
 * - /api/**：接口响应带登录态，缓存会造成越权留档
 * - /media/**：签名地址有时效，缓存后过期仍可读，等于绕过鉴权
 * - 任何 HTML / 导航请求：登出后仍能看到上一用户的页面
 * 首次访问不做整站预缓存，只做运行时缓存。
 *
 * ── 版本号策略（避免旧缓存卡住更新）──────────────────────────────
 * 1. CACHE_NAME 只在「缓存规则」变化时手动 +1（例如新增加白路径、改缓存策略）。
 *    日常发版不用改：/_next/static/** 的 URL 自带内容哈希，新构建天然是新地址。
 * 2. sw.js 本身由 next.config.ts 强制 `Cache-Control: no-store`，
 *    浏览器每次导航都会拉新脚本；内容有字节变化才会安装新 SW。
 * 3. 新 SW install 时 skipWaiting，activate 时删掉所有非当前 CACHE_NAME 的缓存
 *    并 clients.claim()，所以旧缓存不会残留、也不会继续拦截请求。
 * 4. 不缓存 HTML 是这套策略成立的前提：页面永远走网络，拿到的新 HTML 会引用
 *    新的静态产物哈希，不依赖 SW 主动刷新。
 * 5. 本地开发不注册 SW（见 ServiceWorkerRegister），调试缓存问题时先注销再刷新。
 */
const CACHE_NAME = "cindow-static-v1";
const STATIC_PREFIX = "/_next/static/";
// 静态产物只增不减会撑爆存储：按插入顺序保留最近的 120 条
const MAX_ENTRIES = 120;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 导航请求（含 RSC 整页刷新）一律走网络，绝不落缓存
  if (request.mode === "navigate") return;

  // 白名单之外的一律不接管：/api、/media、页面 HTML、manifest、sw.js 等
  if (!url.pathname.startsWith(STATIC_PREFIX)) return;

  event.respondWith(cacheFirst(request));
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok && response.status === 200 && response.type === "basic") {
    await cache.put(request, response.clone());
    await trim(cache);
  }
  return response;
}

/** 超出上限时按插入顺序淘汰最旧的一批，避免缓存无限增长 */
async function trim(cache) {
  const keys = await cache.keys();
  const overflow = keys.length - MAX_ENTRIES;
  if (overflow <= 0) return;
  await Promise.all(keys.slice(0, overflow).map((key) => cache.delete(key)));
}
