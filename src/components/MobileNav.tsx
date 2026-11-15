"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./icons/Icon";
import { Logo, Wordmark } from "./Logo";

type NavCategory = { id: string; name: string; slug: string };

/** 分区 slug → 图标；新增分区未登记时退回 i-tag */
const CATEGORY_ICON: Record<string, IconName> = {
  animation: "cat-animation",
  knowledge: "cat-knowledge",
  life: "cat-life",
  music: "cat-music",
  tech: "cat-tech",
  game: "cat-game",
};

const LIBRARY: Array<{ href: string; label: string; icon: IconName }> = [
  { href: "/library/favorites", label: "收藏", icon: "bookmark" },
  { href: "/library/watch-later", label: "稍后再看", icon: "clock" },
  { href: "/library/history", label: "观看历史", icon: "history" },
];

function itemClass(active: boolean) {
  return `flex min-h-11 items-center gap-2.5 rounded-md px-2.5 text-sm transition ${
    active ? "bg-accent-soft font-medium text-accent-strong" : "text-ink-soft hover:bg-surface"
  }`;
}

/**
 * 窄屏（< md）导航抽屉。
 *
 * 顶栏在 768px 以下放不下整套导航，之前只留了搜索与 RSS 两个图标，
 * 手机上找不到「分区 / 我的库 / 创作中心 / 通知」入口。这里用抽屉补齐：
 * 入口分组与桌面侧栏一致，底部安全区由 env(safe-area-inset-bottom) 兜住。
 * 抽屉通过 portal 挂到 body，避免顶栏的 backdrop-filter 变成 fixed 的包含块。
 */
export function MobileNav({
  categories,
  user,
  unreadCount,
}: {
  categories: NavCategory[];
  user: { username: string; displayName: string } | null;
  unreadCount: number;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // 路由变化就收起抽屉，避免返回后还盖在页面上
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (event.key !== "Tab") return;

      // 抽屉是模态：Tab / Shift+Tab 只在抽屉内部循环，不落到背后的页面
      const root = drawerRef.current;
      if (!root) return;
      const nodes = Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]):not([tabindex="-1"]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
        ),
      );
      if (nodes.length === 0) return;

      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (event.shiftKey && (active === first || !root.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !root.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);

    // 锁滚动：只在抽屉打开期间改 body，关闭时还原，不碰 globals.css
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();

    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
      triggerRef.current?.focus();
    };
  }, [open]);

  const isCategory = (slug: string) => pathname === `/c/${slug}`;
  // 首页与分区页都靠 BrowseShell 渲染分区胶囊，抽屉里同步高亮
  const onFeed = pathname === "/" || pathname.startsWith("/c/");

  const drawer = (
    <div
      ref={drawerRef}
      className="fixed inset-0 z-[70] md:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="站点导航"
    >
      {/* 抽屉压底必须是恒定深色：ink 会跟主题翻面，深色下会变成一层浅灰把页面提亮 */}
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭导航"
        onClick={() => setOpen(false)}
        className="absolute inset-0 h-full w-full cursor-default bg-[rgb(24_19_12_/_0.45)]"
      />

      <div
        className="glass-strong absolute inset-y-0 left-0 flex w-[86vw] max-w-[330px] flex-col border-r border-line shadow-lg"
        style={{
          // 横屏刘海与底部手势条都要让开；safe-area 只在组件内联，不写进 globals.css
          paddingTop: "env(safe-area-inset-top, 0px)",
          paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 12px)",
          paddingLeft: "env(safe-area-inset-left, 0px)",
        }}
      >
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <Link href="/" className="flex min-h-11 items-center gap-2 text-accent" onClick={() => setOpen(false)}>
            <Logo />
            <Wordmark />
          </Link>
          <button
            ref={closeRef}
            type="button"
            onClick={() => setOpen(false)}
            aria-label="关闭导航"
            className="flex h-11 w-11 items-center justify-center rounded-full text-ink-soft transition hover:bg-surface"
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
          <nav aria-label="发现" className="space-y-0.5">
            <p className="px-2 pb-1 text-2xs font-medium uppercase tracking-[0.14em] text-faint">发现</p>
            <Link href="/" aria-current={onFeed ? "page" : undefined} className={itemClass(onFeed)} onClick={() => setOpen(false)}>
              <Icon name="grid" size={18} />
              全部
            </Link>
            <Link
              href="/search"
              aria-current={pathname === "/search" ? "page" : undefined}
              className={itemClass(pathname === "/search")}
              onClick={() => setOpen(false)}
            >
              <Icon name="search" size={18} />
              搜索
            </Link>
            <Link
              href="/rss"
              aria-current={pathname === "/rss" ? "page" : undefined}
              className={itemClass(pathname === "/rss")}
              onClick={() => setOpen(false)}
            >
              <Icon name="list" size={18} />
              RSS 订阅
            </Link>
          </nav>

          {categories.length > 0 && (
            <>
              <div className="my-3 h-px bg-line" aria-hidden="true" />
              <p className="px-2 pb-1 text-2xs font-medium uppercase tracking-[0.14em] text-faint">分区</p>
              <nav aria-label="分区" className="space-y-0.5">
                {categories.map((category) => (
                  <Link
                    key={category.id}
                    href={`/c/${category.slug}`}
                    aria-current={isCategory(category.slug) ? "page" : undefined}
                    className={itemClass(isCategory(category.slug))}
                    onClick={() => setOpen(false)}
                  >
                    <Icon name={CATEGORY_ICON[category.slug] ?? "tag"} size={18} />
                    {category.name}
                  </Link>
                ))}
              </nav>
            </>
          )}

          <div className="my-3 h-px bg-line" aria-hidden="true" />
          <p className="px-2 pb-1 text-2xs font-medium uppercase tracking-[0.14em] text-faint">我的库</p>
          <nav aria-label="我的库" className="space-y-0.5">
            {LIBRARY.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={pathname === item.href ? "page" : undefined}
                className={itemClass(pathname === item.href)}
                onClick={() => setOpen(false)}
              >
                <Icon name={item.icon} size={18} />
                {item.label}
              </Link>
            ))}
            {user && (
              <Link
                href="/notifications"
                aria-current={pathname === "/notifications" ? "page" : undefined}
                className={itemClass(pathname === "/notifications")}
                onClick={() => setOpen(false)}
              >
                <Icon name="bell" size={18} />
                通知
                {unreadCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="ml-auto inline-flex min-w-[20px] items-center justify-center rounded-full bg-danger px-1.5 text-[10px] font-semibold leading-[18px] text-on-danger"
                  >
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </Link>
            )}
          </nav>

          <div className="my-3 h-px bg-line" aria-hidden="true" />
          <p className="px-2 pb-1 text-2xs font-medium uppercase tracking-[0.14em] text-faint">创作</p>
          <nav aria-label="创作" className="space-y-0.5">
            <Link
              href="/studio"
              aria-current={pathname === "/studio" ? "page" : undefined}
              className={itemClass(pathname === "/studio")}
              onClick={() => setOpen(false)}
            >
              <Icon name="upload" size={18} />
              创作中心
            </Link>
            {user && (
              <Link
                href={`/u/${user.username}`}
                aria-current={pathname === `/u/${user.username}` ? "page" : undefined}
                className={itemClass(pathname === `/u/${user.username}`)}
                onClick={() => setOpen(false)}
              >
                <Icon name="user" size={18} />
                个人主页
              </Link>
            )}
            {user && (
              <Link
                href="/settings"
                aria-current={pathname.startsWith("/settings") ? "page" : undefined}
                className={itemClass(pathname.startsWith("/settings"))}
                onClick={() => setOpen(false)}
              >
                <Icon name="settings" size={18} />
                账号设置
              </Link>
            )}
            {!user && (
              <Link
                href="/login"
                aria-current={pathname === "/login" ? "page" : undefined}
                className={itemClass(pathname === "/login")}
                onClick={() => setOpen(false)}
              >
                <Icon name="user" size={18} />
                登录
              </Link>
            )}
          </nav>
        </div>

        <p className="border-t border-line px-4 pt-3 text-2xs text-faint">
          {user ? `已登录 · @${user.username}` : "全站内容登录后可见"}
        </p>
      </div>
    </div>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="打开导航"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line-strong bg-surface text-ink-soft transition hover:border-accent hover:text-accent md:hidden"
      >
        <Icon name="menu" size={20} />
      </button>
      {mounted && open ? createPortal(drawer, document.body) : null}
    </>
  );
}
