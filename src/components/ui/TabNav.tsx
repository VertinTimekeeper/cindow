"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type TabItem = { href: string; label: string; count?: number };

/** 页内 Tabs：38px 高，选中青绿字 + 2px 青绿下划线（不用胶囊替代） */
export function TabNav({ items }: { items: TabItem[] }) {
  const pathname = usePathname();

  return (
    <nav
      aria-label="页面分类"
      className="-mb-px flex gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {items.map((item) => {
        const base = item.href.split("?")[0];
        const active = pathname === base;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex h-[38px] shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm transition ${
              active
                ? "border-accent font-medium text-accent"
                : "border-transparent text-ink-soft hover:text-accent"
            }`}
          >
            {item.label}
            {typeof item.count === "number" && (
              <span className="tabular-nums text-2xs text-muted">{item.count}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
