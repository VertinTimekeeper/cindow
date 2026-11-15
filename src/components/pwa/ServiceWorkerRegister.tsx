"use client";

import { useEffect } from "react";

/**
 * 只做运行时注册，不预缓存任何资源。
 * 开发环境不注册，避免 Next dev 的临时产物被缓存后出现「改了代码还是旧页面」。
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    const register = () => {
      navigator.serviceWorker
        .register("/sw.js", {
          scope: "/",
          // 不要用 HTTP 缓存里的 sw.js 做更新判断；服务器已对 /sw.js 设 no-store
          updateViaCache: "none",
        })
        .then((registration) => {
          // 每次进站主动查一次更新：新版本 install 后 skipWaiting 立即接管，
          // 旧缓存由 activate 清理，不需要用户手动清站点数据
          void registration.update().catch(() => {});
        })
        .catch((error) => {
          console.error("[pwa] Service Worker 注册失败", error);
        });
    };

    if (document.readyState === "complete") {
      register();
      return;
    }
    window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);

  return null;
}
