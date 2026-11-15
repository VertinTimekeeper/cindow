import Link from "next/link";
import type { SearchSort } from "@/lib/search-text";

const OPTIONS: Array<{ value: SearchSort; label: string; title: string }> = [
  { value: "relevance", label: "相关度", title: "标题命中优先于简介" },
  { value: "latest", label: "最新", title: "按发布时间倒序" },
  { value: "views", label: "播放量", title: "按播放量倒序" },
];

/** 排序切换只改 URL，服务端据此重查；链接由页面连同 q/标签一起生成，不带游标 */
export function SearchSortTabs({
  current,
  hrefs,
}: {
  current: SearchSort;
  hrefs: Record<SearchSort, string>;
}) {
  return (
    <nav aria-label="结果排序" className="flex items-center gap-1 text-xs">
      <span className="mr-1 text-faint">排序</span>
      {OPTIONS.map((option) => {
        const active = option.value === current;
        return (
          <Link
            key={option.value}
            href={hrefs[option.value]}
            title={option.title}
            aria-current={active ? "page" : undefined}
            scroll={false}
            className={`inline-flex h-7 items-center rounded-full border px-2.5 transition ${
              active
                ? "border-accent bg-accent-soft font-medium text-accent-strong"
                : "border-line-strong bg-sunken text-ink-soft hover:border-accent hover:text-accent"
            }`}
          >
            {option.label}
          </Link>
        );
      })}
    </nav>
  );
}
