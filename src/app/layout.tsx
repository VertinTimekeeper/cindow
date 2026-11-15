import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import "./globals.css";
import { IconSprite } from "@/components/icons/IconSprite";
import { SiteHeader } from "@/components/SiteHeader";
import { SystemThemeSync } from "@/components/theme/SystemThemeSync";
import { THEME_INIT_SCRIPT } from "@/components/theme/theme-script";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";
import { ServiceWorkerRegister } from "@/components/pwa/ServiceWorkerRegister";
import {
  SITE_DESCRIPTION,
  SITE_LOCALE,
  SITE_NAME,
  SITE_TITLE,
  ogImageUrl,
  siteUrl,
} from "@/lib/seo";

export const metadata: Metadata = {
  // 相对链接（canonical、OG 图）统一按站点地址补全；生产必须配置 NEXT_PUBLIC_SITE_URL
  metadataBase: new URL(siteUrl()),
  title: {
    default: SITE_TITLE,
    template: "%s · Cindow",
  },
  description: SITE_DESCRIPTION,
  applicationName: "Cindow",
  // iOS 添加到主屏：独立窗口、状态栏与标题；启动图见 docs/mobile-audit.md §4
  appleWebApp: {
    capable: true,
    title: "Cindow",
    statusBarStyle: "default",
  },
  // 安卓走 manifest，iOS 只认 apple-touch-icon；复用已有的 192 图标，不新画图标
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
  // iOS 会把数字串自动识别成电话链接，播放页的时长/计数会被误判
  formatDetection: { telephone: false },
  // 私域自用站：全站不参与搜索收录（与 Caddyfile 的 X-Robots-Tag 保持一致）
  robots: { index: false, follow: false },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: SITE_LOCALE,
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [{ url: ogImageUrl(), width: 1200, height: 630, alt: SITE_NAME }],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [ogImageUrl()],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // 全面屏让内容延伸到安全区，实际内边距由 globals.css 里的 env(safe-area-inset-*) 补齐
  viewportFit: "cover",
  // 浏览器 UI（地址栏 / 状态栏）跟主题走；安装后的独立窗口只认 manifest 里那个静态色
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5efe3" },
    { media: "(prefers-color-scheme: dark)", color: "#15130f" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Next 15 起 headers() 是异步的；nonce 由 middleware 写入请求头，Next 会用它给自身脚本打标
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <html lang="zh-CN">
      <head>
        <meta property="csp-nonce" content={nonce ?? ""} />
        {/* Next 16 的 appleWebApp.capable 只输出标准 mobile-web-app-capable；
            iOS 16.4 以下仍只认 Apple 这条，安装后才会真正无地址栏 */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
        {/* 同步执行、先于首次绘制：先定主题再加载样式，避免先白后黑 */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">
        <IconSprite />
        <SystemThemeSync />
        {/* 键盘用户的第一站：跳过页头与导航，直接落到正文 */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:inline-flex focus:h-11 focus:items-center focus:rounded-md focus:bg-surface focus:px-4 focus:text-sm focus:font-medium focus:text-accent-strong focus:shadow-md"
        >
          跳到主内容
        </a>
        <SiteHeader />
        <main id="main-content" tabIndex={-1}>
          {children}
        </main>
        <footer className="mt-16 border-t border-line bg-surface-soft py-8">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
              <span className="font-serif font-semibold tracking-[0.08em] text-ink">Cindow</span>
              <span>个人练习项目 · 不对外传播</span>
              <nav aria-label="站点文本" className="ml-auto flex flex-wrap gap-x-4 gap-y-1">
                <Link href="/legal/privacy" className="transition hover:text-accent">
                  隐私政策
                </Link>
                <Link href="/legal/terms" className="transition hover:text-accent">
                  用户协议
                </Link>
                <Link href="/legal/compliance" className="transition hover:text-accent">
                  数据合规
                </Link>
              </nav>
            </div>
            <p className="mt-2 text-2xs text-faint">所有视频素材为本地合成示例</p>
          </div>
        </footer>
        <InstallPrompt />
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
