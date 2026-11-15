import type { MetadataRoute } from "next";

/**
 * Android Chrome 的安装信息；图标都在 public/icons 下，本地生成，不依赖外链。
 *
 * theme_color / background_color 只能是单一静态值，manifest 不支持按
 * prefers-color-scheme 切换；这里取与 globals.css 的 --color-paper 一致的值
 * （#f5efe3）。浏览器地址栏 / 状态栏的深浅切换由 layout.tsx 的 viewport.themeColor
 * 负责，安装后的独立窗口固定用这个宣纸白，详见 docs/mobile-audit.md §4。
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Cindow",
    short_name: "Cindow",
    description: "个人视频社区站点，登录后浏览全站内容。",
    lang: "zh-CN",
    dir: "ltr",
    // 登录态走 Cookie，start_url 用站点根即可；scope 不设子路径，避免独立窗口里丢链接
    start_url: "/",
    scope: "/",
    display: "standalone",
    display_override: ["standalone"],
    // 不锁横屏：播放页要允许横屏看视频，强制 portrait 会把全屏播放也锁死
    orientation: "any",
    theme_color: "#f5efe3",
    background_color: "#f5efe3",
    categories: ["video", "entertainment"],
    prefer_related_applications: false,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
