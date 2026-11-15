"use client";

import { useMemo, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Icon } from "@/components/icons/Icon";
import {
  applyTagState,
  hrefWithParams,
  MAX_TAG_FILTERS,
  parseTagState,
  type TagFacet,
  type TagMode,
} from "@/lib/tags";

/** 折叠时先摆这么多个，其余收进「展开全部」 */
const COLLAPSED_COUNT = 10;

const MODE_LABEL: Record<TagMode, string> = { all: "同时满足", any: "任一满足" };

// 未选中用 sunken 而不是 surface：深色主题下 surface 仍是浅色，浅字压浅底会看不清
function chipClass(active: boolean) {
  return `inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-xs transition disabled:cursor-not-allowed disabled:opacity-45 ${
    active
      ? "border-accent bg-accent-soft font-medium text-accent-strong"
      : "border-line-strong bg-sunken text-ink-soft hover:border-accent hover:text-accent"
  }`;
}

/**
 * 标签筛选条：只读 URL 作为唯一状态，点选即 router.push 新查询串，
 * 由服务端按新条件重新查一遍，因此刷新 / 分享链接 / 前进后退都能还原同一结果。
 */
export function TagFilter({ facets }: { facets: TagFacet[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [expanded, setExpanded] = useState(false);
  const [pending, startTransition] = useTransition();

  const { tags: selected, tagMode } = useMemo(
    () => parseTagState(new URLSearchParams(searchParams.toString())),
    [searchParams],
  );

  const commit = (nextTags: string[], nextMode: TagMode) => {
    const params = new URLSearchParams(searchParams.toString());
    // 只剩一个标签时 all / any 等价，顺手把 tagMode 收干净；游标在 applyTagState 里一并清掉
    applyTagState(params, { tags: nextTags, tagMode: nextTags.length > 1 ? nextMode : "all" });
    startTransition(() => router.push(hrefWithParams(pathname, params), { scroll: false }));
  };

  const facetOf = (value: string) => facets.find((facet) => facet.slug === value || facet.name === value);
  const labelOf = (value: string) => facetOf(value)?.name ?? value;
  const isSelected = (facet: TagFacet) => selected.includes(facet.slug) || selected.includes(facet.name);

  const available = facets.filter((facet) => !isSelected(facet));
  const atLimit = selected.length >= MAX_TAG_FILTERS;
  const hiddenCount = available.length - COLLAPSED_COUNT;
  const shown = expanded || hiddenCount <= 0 ? available : available.slice(0, COLLAPSED_COUNT);

  const toggle = (facet: TagFacet) => {
    if (isSelected(facet)) {
      commit(
        selected.filter((value) => value !== facet.slug && value !== facet.name),
        tagMode,
      );
      return;
    }
    if (atLimit) return;
    commit([...selected, facet.slug], tagMode);
  };

  // 范围内没有标签、URL 上也没带标签时整块不渲染，避免留一条空壳
  if (facets.length === 0 && selected.length === 0) return null;

  return (
    <section
      aria-label="标签筛选"
      aria-busy={pending}
      className="mb-4 rounded-[var(--radius-card)] border border-line bg-surface-soft/60 px-3 py-2.5 sm:px-4"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-soft">
          <Icon name="tag" size={14} />
          标签
        </span>

        {selected.length > 1 && (
          <>
            <div
              role="group"
              aria-label="多标签组合方式"
              className="flex items-center rounded-full border border-line-strong bg-sunken p-0.5"
            >
              {(["all", "any"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={tagMode === mode}
                  disabled={pending}
                  onClick={() => commit(selected, mode)}
                  className={`h-6 rounded-full px-2.5 text-2xs transition ${
                    tagMode === mode
                      ? "bg-accent font-medium text-paper"
                      : "text-muted hover:text-accent"
                  }`}
                >
                  {MODE_LABEL[mode]}
                </button>
              ))}
            </div>
            <span className="text-2xs text-muted">
              {tagMode === "all" ? "结果需同时包含所选标签" : "命中任一标签即显示"}
            </span>
          </>
        )}

        {atLimit && <span className="text-2xs text-warn">最多同时筛选 {MAX_TAG_FILTERS} 个</span>}

        {selected.length > 0 && (
          <button
            type="button"
            onClick={() => commit([], "all")}
            disabled={pending}
            className="ml-auto text-2xs text-muted underline underline-offset-2 transition hover:text-accent disabled:opacity-45"
          >
            全部清除
          </button>
        )}
        {pending && (
          <span role="status" className="text-2xs text-faint">
            筛选中…
          </span>
        )}
      </div>

      {selected.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-2xs text-faint">已选</span>
          {selected.map((value) => (
            <button
              key={`selected-${value}`}
              type="button"
              aria-pressed={true}
              disabled={pending}
              aria-label={`取消标签 ${labelOf(value)}`}
              onClick={() => commit(selected.filter((item) => item !== value), tagMode)}
              className={chipClass(true)}
            >
              {labelOf(value)}
              <Icon name="x" size={14} className="opacity-60" />
            </button>
          ))}
        </div>
      )}

      {available.length > 0 && (
        <>
          <div
            className={`mt-2 flex flex-wrap items-center gap-1.5 ${
              expanded ? "max-h-[132px] overflow-y-auto overscroll-contain pr-1" : ""
            }`}
          >
            {selected.length > 0 && <span className="text-2xs text-faint">可选</span>}
            {shown.map((facet) => (
              <button
                key={facet.slug}
                type="button"
                aria-pressed={false}
                disabled={pending || atLimit}
                title={atLimit ? `最多同时筛选 ${MAX_TAG_FILTERS} 个标签` : undefined}
                onClick={() => toggle(facet)}
                className={chipClass(false)}
              >
                {facet.name}
                <span className="tabular-nums text-2xs text-faint">{facet.count}</span>
              </button>
            ))}
          </div>

          {hiddenCount > 0 && (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
              className="mt-1.5 inline-flex items-center gap-1 text-2xs text-muted transition hover:text-accent"
            >
              {expanded ? "收起" : `展开全部（${available.length}）`}
              <Icon
                name="chevron-down"
                size={14}
                className={`transition-transform ${expanded ? "rotate-180" : ""}`}
              />
            </button>
          )}
        </>
      )}
    </section>
  );
}
