import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getCategories } from "@/lib/queries";
import { getPopularSearchTags, getSearchResults, getSearchTagFacets } from "@/lib/search";
import { parseSearchSort, suggestKeywords, tokenizeQuery, type SearchSort } from "@/lib/search-text";
import { hrefWithParams, parseTagState, type TagFacet } from "@/lib/tags";
import { BrowseShell } from "@/components/BrowseShell";
import { TagFilter } from "@/components/feed/TagFilter";
import { Icon } from "@/components/icons/Icon";
import { EmptyState } from "@/components/ui/EmptyState";
import { SearchResults } from "./_components/SearchResults";
import { SearchSortTabs } from "./_components/SearchSortTabs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "搜索" };

const SORT_LABEL: Record<SearchSort, string> = {
  relevance: "相关度",
  latest: "最新",
  views: "播放量",
};

const SORT_OPTIONS: SearchSort[] = ["relevance", "latest", "views"];

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function tagLinks(facets: TagFacet[]) {
  return facets.map((facet) => (
    <Link
      key={facet.slug}
      href={hrefWithParams("/search", new URLSearchParams({ q: facet.name }))}
      className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-sunken px-2.5 py-1 text-xs text-ink-soft transition hover:border-accent hover:text-accent"
    >
      {facet.name}
      <span className="tabular-nums text-2xs text-faint">{facet.count}</span>
    </Link>
  ));
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const rawSearch = await searchParams;
  const keyword = firstValue(rawSearch.q)?.trim() ?? "";
  const tokens = tokenizeQuery(keyword);
  const hasQuery = tokens.length > 0;
  const sort = parseSearchSort(firstValue(rawSearch.sort));

  // 标签状态只从 URL 读；服务端据此查库，刷新与分享链接都能还原同一结果
  const tagState = parseTagState(rawSearch);
  const filtering = tagState.tags.length > 0;
  // 只有标签没有关键词也要出结果：/search?tag=xxx 是可分享的筛选入口
  const active = hasQuery || filtering;

  const viewer = await getCurrentUser();
  if (!viewer) {
    const next = new URLSearchParams();
    if (keyword) next.set("q", keyword);
    for (const tag of tagState.tags) next.append("tag", tag);
    if (tagState.tagMode === "any") next.set("tagMode", "any");
    if (sort !== "relevance") next.set("sort", sort);
    redirect(`/login?next=${encodeURIComponent(hrefWithParams("/search", next))}`);
  }

  const [categories, result, facets] = await Promise.all([
    getCategories(),
    active
      ? getSearchResults({
          q: keyword,
          sort,
          tags: tagState.tags,
          tagMode: tagState.tagMode,
          limit: 12,
        })
      : Promise.resolve({ items: [], nextCursor: null }),
    active ? getSearchTagFacets({ q: keyword }) : Promise.resolve([] as TagFacet[]),
  ]);

  // 只在空态需要出口时才查热门标签，正常有结果的请求不多付一次聚合
  const needsDiscovery = !active || result.items.length === 0;
  const popularTags = needsDiscovery ? await getPopularSearchTags(8) : [];

  const sortHrefs = Object.fromEntries(
    SORT_OPTIONS.map((option) => {
      const params = new URLSearchParams();
      if (keyword) params.set("q", keyword);
      for (const tag of tagState.tags) params.append("tag", tag);
      if (tagState.tagMode === "any" && tagState.tags.length > 1) params.set("tagMode", "any");
      if (option !== "relevance") params.set("sort", option);
      // 不放 cursor：换排序必须从第一页重新开始
      return [option, hrefWithParams("/search", params)];
    }),
  ) as Record<SearchSort, string>;

  const clearParams = new URLSearchParams();
  if (keyword) clearParams.set("q", keyword);
  if (sort !== "relevance") clearParams.set("sort", sort);
  const clearHref = hrefWithParams("/search", clearParams);

  const suggestions = suggestKeywords(keyword);

  const discovery = (
    <div className="space-y-3">
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-muted">
          <span>试试更短的关键词</span>
          {suggestions.map((suggestion) => (
            <Link
              key={suggestion}
              href={hrefWithParams("/search", new URLSearchParams({ q: suggestion }))}
              className="inline-flex h-7 items-center rounded-full border border-accent/40 bg-accent-soft px-2.5 text-xs font-medium text-accent-strong transition hover:border-accent"
            >
              {suggestion}
            </Link>
          ))}
        </div>
      )}

      {popularTags.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-xs text-muted">
            <Icon name="tag" size={14} />
            热门标签
          </span>
          {tagLinks(popularTags)}
        </div>
      )}
    </div>
  );

  const emptyAction = filtering ? (
    <div className="space-y-4">
      <Link
        href={clearHref}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-accent/40 bg-accent-soft px-3 text-xs font-medium text-accent-strong transition hover:border-accent"
      >
        <Icon name="x" size={14} />
        清除筛选
      </Link>
      {popularTags.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <span className="text-xs text-muted">或看看热门标签</span>
          {tagLinks(popularTags)}
        </div>
      )}
    </div>
  ) : (
    discovery
  );

  return (
    <BrowseShell categories={categories}>
      {/* lg 以下顶栏不显示搜索框，搜索页自己带一个，避免「提示去顶部搜索」却找不到入口 */}
      <form action="/search" role="search" className="mb-4 lg:hidden">
        <label className="flex h-11 items-center gap-2 rounded-full border border-line-strong bg-surface px-3.5 transition focus-within:border-accent">
          <Icon name="search" size={16} className="text-faint" />
          <input
            type="search"
            name="q"
            defaultValue={keyword}
            placeholder="搜索视频、标签、创作者"
            className="w-full bg-transparent text-sm outline-none placeholder:text-faint"
            aria-label="搜索"
          />
        </label>
      </form>

      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-ink">
            {keyword ? `「${keyword}」的搜索结果` : filtering ? "按标签筛选" : "搜索"}
          </h1>
          <span className="title-rule mt-2" aria-hidden="true" />
          <p className="mt-2 text-xs text-muted">
            {keyword
              ? `匹配标题、简介、作者名与标签，按${SORT_LABEL[sort]}排序${
                  result.items.length ? "" : "，没有命中"
                }`
              : filtering
                ? `只看所选标签下的视频，按${SORT_LABEL[sort]}排序`
                : "在上方搜索框输入关键词，支持标题、简介、作者名与标签"}
          </p>
        </div>

        {active && <SearchSortTabs current={sort} hrefs={sortHrefs} />}
      </div>

      {active ? (
        <>
          <TagFilter facets={facets} />
          <SearchResults
            initial={result}
            q={keyword}
            sort={sort}
            tags={tagState.tags}
            tagMode={tagState.tagMode}
            tokens={tokens}
            emptyTitle={
              filtering ? "没有符合所选标签的视频" : `没有找到与「${keyword}」相关的视频`
            }
            emptyHint={
              filtering
                ? "试试切到「任一满足」，或者清除标签后按关键词重搜。"
                : "试试更短的关键词，或者只搜标签名。"
            }
            emptyAction={emptyAction}
          />
        </>
      ) : (
        <EmptyState
          title={keyword ? "这个关键词没有可检索的文字" : "输入关键词开始搜索"}
          hint={
            keyword
              ? "试试包含文字、作者名或标签的关键词。"
              : "支持标题、简介、作者名与标签；大小写与全半角不影响结果。"
          }
          icon="search"
          action={discovery}
        />
      )}
    </BrowseShell>
  );
}
