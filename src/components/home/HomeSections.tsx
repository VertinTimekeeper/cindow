import Link from "next/link";
import type { ReactNode } from "react";
import type { Category } from "@prisma/client";
import { Icon, type IconName } from "@/components/icons/Icon";
import { MediaImage } from "@/components/ui/MediaImage";
import { formatDuration } from "@/lib/format";
import type { ContinueItem } from "@/lib/home";
import type { TagFacet } from "@/lib/tags";

/**
 * 首页横向区块外壳：标题 + 一句可解释的说明 + 右侧「查看全部」+ 一行横向滚动。
 * 只有一行，不换行、不无限加载；更多内容交给「查看全部」的去处。
 */
export function HomeSection({
  title,
  hint,
  href,
  linkLabel = "查看全部",
  children,
}: {
  title: string;
  hint?: string;
  /** 没有合适的全量页时不传，右侧就不出链接 */
  href?: string;
  linkLabel?: string;
  children: ReactNode;
}) {
  return (
    <section className="mb-8">
      <div className="mb-3 flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-ink">{title}</h2>
          {hint && <p className="mt-1 line-clamp-1 text-xs text-muted">{hint}</p>}
        </div>
        {href && (
          <Link
            href={href}
            className="inline-flex shrink-0 items-center gap-0.5 text-xs text-accent transition hover:text-accent-strong hover:underline"
          >
            {linkLabel}
            <Icon name="chevron-right" size={14} />
          </Link>
        )}
      </div>
      <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
        {children}
      </div>
    </section>
  );
}

/** 首页标签条最多列出的热门标签数；更多的只在搜索页展示 */
const HOME_TAG_LIMIT = 10;

function homeTagChipClass(active: boolean) {
  return `inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-xs transition ${
    active
      ? "border-accent bg-accent-soft font-medium text-accent-strong"
      : "border-line-strong bg-sunken text-ink-soft hover:border-accent hover:text-accent"
  }`;
}

/**
 * 首页标签筛选条：「全部」+ 最多 10 个热门标签，单选，横向滚动不换行。
 * 状态只存在于 URL（`?tag=slug`），点选即由服务端重新查询；排序始终是发布时间倒序，
 * 标签只收窄结果，不做命中置顶或二次排序。选中的标签不在前 10 时补进来，
 * 避免「正在筛选中却看不到当前条件」。
 */
export function HomeTagStrip({ facets, active }: { facets: TagFacet[]; active: string[] }) {
  const isActive = (value: string) => active.includes(value);
  const top = facets.slice(0, HOME_TAG_LIMIT);
  const extras = active.filter(
    (value) => !top.some((facet) => facet.slug === value || facet.name === value),
  );

  if (top.length === 0 && extras.length === 0) return null;

  const hrefOf = (slug?: string) =>
    slug ? `/?tag=${encodeURIComponent(slug)}#latest` : "/#latest";

  return (
    <nav
      aria-label="标签筛选"
      className="mb-4 flex items-center gap-1.5 overflow-x-auto overscroll-x-contain pb-1"
    >
      <span className="inline-flex shrink-0 items-center gap-1 text-xs text-faint">
        <Icon name="tag" size={14} />
        标签
      </span>
      <Link
        href={hrefOf()}
        aria-current={active.length === 0 ? "page" : undefined}
        className={homeTagChipClass(active.length === 0)}
      >
        全部
      </Link>
      {top.map((facet) => {
        const selected = isActive(facet.slug) || isActive(facet.name);
        return (
          <Link
            key={facet.slug}
            href={hrefOf(selected ? undefined : facet.slug)}
            aria-current={selected ? "page" : undefined}
            className={homeTagChipClass(selected)}
          >
            {facet.name}
            <span className="tabular-nums text-2xs text-faint">{facet.count}</span>
          </Link>
        );
      })}
      {extras.map((value) => (
        <Link
          key={`extra-${value}`}
          href={hrefOf()}
          aria-current="page"
          className={homeTagChipClass(true)}
        >
          {value}
        </Link>
      ))}
    </nav>
  );
}

/**
 * 继续观看卡片：封面底部一条进度条 + 「还剩 mm:ss」。
 * 链接直接进 /watch/{id}，播放页会读服务端进度并自动续播，不需要额外的 query 参数。
 */
export function ContinueWatchingCard({
  video,
  priority = false,
}: {
  video: ContinueItem;
  priority?: boolean;
}) {
  return (
    <article className="w-[236px] shrink-0 snap-start sm:w-[248px]">
      <Link
        href={`/watch/${video.id}`}
        className="group block"
        aria-label={`继续观看《${video.title}》，还剩 ${formatDuration(video.remainingSec)}`}
      >
        <div className="relative overflow-hidden rounded-[var(--radius-card)] border border-line bg-sunken">
          <MediaImage
            src={video.coverUrl}
            alt={`视频封面：${video.title}`}
            ratio="video"
            priority={priority}
            className="w-full"
            fallbackLabel="暂无封面"
          />

          <span className="pointer-events-none absolute bottom-2 left-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-2xs tabular-nums text-[color:var(--on-gradient)]">
            还剩 {formatDuration(video.remainingSec)}
          </span>

          <span className="pointer-events-none absolute bottom-2 right-1.5 rounded bg-black/60 px-1 py-px text-[10px] tabular-nums text-[color:var(--on-gradient)]">
            {formatDuration(video.durationSec)}
          </span>

          <span className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-black/30" aria-hidden="true">
            <span className="progress-fill block h-full" style={{ width: `${video.percent}%` }} />
          </span>
        </div>

        <p className="mt-2 line-clamp-2 min-h-[42px] font-sans text-card font-medium text-ink transition group-hover:text-accent">
          {video.title}
        </p>
        <p className="mt-0.5 text-2xs tabular-nums text-muted">
          看到 {formatDuration(video.progressSec)} / {formatDuration(video.durationSec)}
        </p>
      </Link>
    </article>
  );
}

/** 分区 slug → 图标；与 BrowseShell 侧栏保持同一套 i-cat-*，不新增图标 */
const CATEGORY_ICON: Record<string, IconName> = {
  animation: "cat-animation",
  knowledge: "cat-knowledge",
  life: "cat-life",
  music: "cat-music",
  tech: "cat-tech",
  game: "cat-game",
};

/** 六个分区入口：一行放得下（桌面 6 列），手机两列，不横向滚动 */
export function CategoryEntries({ categories }: { categories: Category[] }) {
  return (
    <nav aria-label="分区入口" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
      {categories.slice(0, 6).map((category) => (
        <Link
          key={category.id}
          href={`/c/${category.slug}`}
          className="group flex items-center gap-2.5 rounded-[var(--radius-card)] border border-line bg-surface px-3 py-2.5 transition hover:border-accent/60 hover:bg-accent-soft"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent-strong transition group-hover:bg-surface">
            <Icon name={CATEGORY_ICON[category.slug] ?? "tag"} size={20} />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-ink group-hover:text-accent-strong">
              {category.name}
            </span>
            <span className="block text-2xs text-faint">按时间倒序</span>
          </span>
        </Link>
      ))}
    </nav>
  );
}
