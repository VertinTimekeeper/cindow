import Link from "next/link";
import type { Category } from "@prisma/client";
import { Icon, type IconName } from "./icons/Icon";

const LIBRARY: Array<{ href: string; label: string; icon: IconName }> = [
  { href: "/library/favorites", label: "收藏", icon: "bookmark" },
  { href: "/library/watch-later", label: "稍后再看", icon: "clock" },
  { href: "/library/history", label: "观看历史", icon: "history" },
];

/** 分区 slug → 图标；新增分区未登记时退回 i-tag，不让侧栏空着 */
const CATEGORY_ICON: Record<string, IconName> = {
  animation: "cat-animation",
  knowledge: "cat-knowledge",
  life: "cat-life",
  music: "cat-music",
  tech: "cat-tech",
  game: "cat-game",
};

function itemClass(active: boolean) {
  return `flex min-h-10 items-center gap-2 rounded-md px-2 text-sm transition ${
    active ? "bg-accent-soft font-medium text-accent-strong" : "text-ink-soft hover:bg-surface"
  }`;
}

/** 浏览壳：左侧栏（发现 / 我的库 / 创作）+ 内容区；手机上分区变横向胶囊 */
export function BrowseShell({
  categories,
  active,
  children,
}: {
  categories: Category[];
  active?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
      <div className="flex gap-8 py-6">
        <aside className="glass sticky top-[76px] hidden w-[176px] shrink-0 self-start rounded-[var(--radius-card)] p-2 lg:block">
          <p className="px-2 pb-1.5 text-2xs font-medium uppercase tracking-[0.14em] text-faint">发现</p>
          <nav aria-label="发现" className="space-y-0.5">
            <Link href="/" aria-current={!active ? "page" : undefined} className={itemClass(!active)}>
              <Icon name="grid" size={18} />
              全部
            </Link>
            {categories.map((c) => (
              <Link
                key={c.id}
                href={`/c/${c.slug}`}
                aria-current={active === c.slug ? "page" : undefined}
                className={itemClass(active === c.slug)}
              >
                <Icon name={CATEGORY_ICON[c.slug] ?? "tag"} size={18} />
                {c.name}
              </Link>
            ))}
            <Link href="/rss" aria-current={active === "rss" ? "page" : undefined} className={itemClass(active === "rss")}>
              <Icon name="list" size={18} />
              RSS 订阅
            </Link>
          </nav>

          <div className="my-3 h-px bg-line" aria-hidden="true" />

          <p className="px-2 pb-1.5 text-2xs font-medium uppercase tracking-[0.14em] text-faint">我的库</p>
          <nav aria-label="我的库" className="space-y-0.5">
            {LIBRARY.map((item) => (
              <Link key={item.href} href={item.href} className={itemClass(false)}>
                <Icon name={item.icon} size={18} />
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="my-3 h-px bg-line" aria-hidden="true" />

          <p className="px-2 pb-1.5 text-2xs font-medium uppercase tracking-[0.14em] text-faint">创作</p>
          <nav aria-label="创作" className="space-y-0.5">
            <Link href="/studio" className={itemClass(false)}>
              <Icon name="upload" size={18} />
              创作中心
            </Link>
          </nav>
        </aside>

        <div className="min-w-0 flex-1">
          {/* 手机上分区胶囊横向滚动：隐藏滚动条、禁止横向回弹串页，左右各留 16px 出血 */}
          <nav
            aria-label="分区"
            className="-mx-4 mb-4 flex gap-2 overflow-x-auto overscroll-x-contain px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0 lg:hidden [&::-webkit-scrollbar]:hidden"
          >
            <Link
              href="/"
              aria-current={!active ? "page" : undefined}
              className={`inline-flex h-7 shrink-0 items-center rounded-full border px-3 text-xs transition ${
                !active ? "border-accent bg-accent text-surface" : "border-line-strong bg-surface text-ink-soft"
              }`}
            >
              全部
            </Link>
            {categories.map((c) => (
              <Link
                key={c.id}
                href={`/c/${c.slug}`}
                aria-current={active === c.slug ? "page" : undefined}
                className={`inline-flex h-7 shrink-0 items-center rounded-full border px-3 text-xs transition ${
                  active === c.slug
                    ? "border-accent bg-accent text-surface"
                    : "border-line-strong bg-surface text-ink-soft"
                }`}
              >
                {c.name}
              </Link>
            ))}
            <Link
              href="/rss"
              aria-current={active === "rss" ? "page" : undefined}
              className={`inline-flex h-7 shrink-0 items-center rounded-full border px-3 text-xs transition ${
                active === "rss"
                  ? "border-accent bg-accent text-surface"
                  : "border-line-strong bg-surface text-ink-soft"
              }`}
            >
              RSS 订阅
            </Link>
          </nav>
          {children}
        </div>
      </div>
    </div>
  );
}
