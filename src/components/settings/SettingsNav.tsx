"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/icons/Icon";

const ITEMS: Array<{ href: string; label: string; icon: IconName }> = [
  { href: "/settings/profile", label: "资料", icon: "user" },
  { href: "/settings/security", label: "安全", icon: "shield" },
  { href: "/settings/playback", label: "播放", icon: "play" },
  { href: "/settings/privacy", label: "隐私", icon: "lock" },
  { href: "/settings/appearance", label: "外观", icon: "spark" },
];

/** 桌面左侧子导航，手机变横向 tab */
export function SettingsNav() {
  const pathname = usePathname();

  return (
    <>
      <aside className="hidden w-[160px] shrink-0 lg:block">
        <p className="px-2 pb-2 text-2xs font-medium uppercase tracking-[0.14em] text-faint">账号设置</p>
        <nav aria-label="账号设置" className="space-y-0.5">
          {ITEMS.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-10 items-center gap-2 rounded-md px-2 text-sm transition ${
                  active ? "bg-accent-soft font-medium text-accent-strong" : "text-ink-soft hover:bg-surface"
                }`}
              >
                <Icon name={item.icon} size={18} />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </aside>

      {/* 手机横向 tab 与页面左右内边距对齐（sm 起容器是 px-6），并隐藏滚动条 */}
      <nav
        aria-label="账号设置"
        className="-mx-4 mb-4 flex gap-2 overflow-x-auto overscroll-x-contain px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:hidden [&::-webkit-scrollbar]:hidden"
      >
        {ITEMS.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`inline-flex h-8 shrink-0 items-center rounded-full border px-3 text-xs transition ${
                active
                  ? "border-accent bg-accent text-surface"
                  : "border-line-strong bg-surface text-ink-soft"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
