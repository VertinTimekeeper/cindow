"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/Logo";
import { Icon } from "@/components/icons/Icon";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISSED_KEY = "cindow:pwa-install-dismissed";
const INSTALLED_KEY = "cindow:pwa-installed";

/**
 * 轻量安装提示：不弹窗、不遮挡播放器。
 * 只在非播放页/登录页出现；已安装、已拒绝、独立窗口内都不再出现。
 */
export function InstallPrompt() {
  const pathname = usePathname();
  const [deferred, setDeferred] = useState<InstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  // iOS 不会派发 beforeinstallprompt，只能给「分享 → 添加到主屏幕」的手动说明
  const [iosHint, setIosHint] = useState(false);

  useEffect(() => {
    if (window.matchMedia("(display-mode: standalone)").matches) return;

    const dismissed =
      localStorage.getItem(DISMISSED_KEY) === "1" || localStorage.getItem(INSTALLED_KEY) === "1";
    // iPadOS 13+ 的 UA 伪装成 Mac，用触摸点数补判
    const isIos =
      /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    if (isIos && !dismissed) setIosHint(true);

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      if (
        localStorage.getItem(DISMISSED_KEY) === "1" ||
        localStorage.getItem(INSTALLED_KEY) === "1"
      ) {
        return;
      }
      setDeferred(event as InstallPromptEvent);
      setVisible(true);
    };

    const onInstalled = () => {
      localStorage.setItem(INSTALLED_KEY, "1");
      setDeferred(null);
      setVisible(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  function dismiss() {
    localStorage.setItem(DISMISSED_KEY, "1");
    setVisible(false);
    setIosHint(false);
    setDeferred(null);
  }

  async function install() {
    if (!deferred) return;
    setBusy(true);
    try {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      if (choice.outcome === "dismissed") {
        localStorage.setItem(DISMISSED_KEY, "1");
      }
      setVisible(false);
      setDeferred(null);
    } catch {
      // 部分浏览器不允许重复 prompt，静默收起即可
      setVisible(false);
    } finally {
      setBusy(false);
    }
  }

  const hiddenRoute = pathname === "/login" || pathname.startsWith("/watch/");
  if ((!visible && !iosHint) || hiddenRoute) return null;

  return (
    <div
      role="region"
      aria-label="安装到主屏幕"
      className="pwa-install-hint fixed inset-x-3 z-50 sm:left-auto sm:right-4 sm:w-[320px]"
    >
      <div className="flex items-start gap-3 rounded-xl border border-line bg-surface p-3 shadow-lg shadow-black/10">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
          <Logo size={22} />
        </span>

        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">把 Cindow 装到主屏幕</p>
          {iosHint && !visible ? (
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              在 Safari 点底部分享按钮，选「添加到主屏幕」，之后从桌面图标独立窗口打开。
            </p>
          ) : (
            <p className="mt-0.5 text-xs leading-relaxed text-muted">独立窗口打开，没有地址栏。</p>
          )}
          {visible ? (
            <button
              type="button"
              onClick={install}
              disabled={busy}
              className="mt-2 h-11 rounded-full bg-ink px-4 text-sm font-medium text-paper transition hover:bg-ink-soft disabled:opacity-50"
            >
              {busy ? "正在唤起…" : "安装"}
            </button>
          ) : (
            <button
              type="button"
              onClick={dismiss}
              className="mt-2 h-11 rounded-full border border-line-strong bg-surface px-4 text-sm font-medium text-ink-soft transition hover:border-accent hover:text-accent"
            >
              知道了
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={dismiss}
          aria-label="不再提示安装"
          className="-mr-1 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint transition hover:bg-paper hover:text-ink"
        >
          <Icon name="x" size={14} />
        </button>
      </div>
    </div>
  );
}
