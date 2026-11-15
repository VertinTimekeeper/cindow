"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { SearchResult } from "@/lib/search";
import type { SearchSort } from "@/lib/search-text";
import type { TagMode } from "@/lib/tags";
import { CARD_GRID } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { SearchResultCard } from "./SearchResultCard";

type Props = {
  initial: SearchResult;
  q: string;
  sort: SearchSort;
  tags: string[];
  tagMode: TagMode;
  tokens: string[];
  emptyTitle: string;
  emptyHint?: string;
  emptyAction?: ReactNode;
};

export function SearchResults({
  initial,
  q,
  sort,
  tags,
  tagMode,
  tokens,
  emptyTitle,
  emptyHint,
  emptyAction,
}: Props) {
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState<string | null>(initial.nextCursor);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  /** 服务端下发新一代首屏时 +1，用来丢弃换排序/换词后回来的旧分页 */
  const generationRef = useRef(0);

  const baseQuery = useMemo(() => {
    const params = new URLSearchParams();
    params.set("q", q);
    params.set("sort", sort);
    tags.forEach((tag) => params.append("tag", tag));
    if (tagMode === "any" && tags.length > 1) params.set("tagMode", "any");
    return params.toString();
  }, [q, sort, tags, tagMode]);

  const loadMore = useCallback(async () => {
    if (!cursor || status === "loading") return;
    const generation = generationRef.current;
    setStatus("loading");
    try {
      const params = new URLSearchParams(baseQuery);
      params.set("cursor", cursor);
      const res = await fetch(`/api/search?${params.toString()}`);
      if (!res.ok) throw new Error("search request failed");
      const data = (await res.json()) as SearchResult;
      if (generation !== generationRef.current) return;
      setItems((prev) => [...prev, ...data.items]);
      setCursor(data.nextCursor);
      setStatus("idle");
    } catch {
      if (generation !== generationRef.current) return;
      setStatus("error");
    }
  }, [baseQuery, cursor, status]);

  // 换关键词/排序/标签后，服务端送来新的 initial：列表与游标一起重置
  useEffect(() => {
    generationRef.current += 1;
    setItems(initial.items);
    setCursor(initial.nextCursor);
    setStatus("idle");
  }, [initial]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !cursor || status === "error") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMore();
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, loadMore, status]);

  if (items.length === 0) {
    return (
      <EmptyState
        title={emptyTitle}
        hint={emptyHint}
        action={emptyAction}
        icon="search"
      />
    );
  }

  return (
    <div>
      <div className={CARD_GRID}>
        {items.map((video, index) => (
          <SearchResultCard key={video.id} video={video} tokens={tokens} priority={index < 4} />
        ))}
        {status === "loading" &&
          Array.from({ length: 4 }).map((_, i) => (
            <div key={`sk-${i}`}>
              <div className="skeleton aspect-video w-full rounded-[var(--radius-card)]" />
              <div className="skeleton mt-2.5 h-3.5 w-4/5" />
              <div className="skeleton mt-1.5 h-3 w-1/2" />
            </div>
          ))}
      </div>

      <div ref={sentinelRef} className="h-8" aria-hidden="true" />

      {status === "error" && (
        <div className="py-6 text-center text-sm text-muted">
          加载失败，
          <button
            type="button"
            onClick={() => {
              setStatus("idle");
              void loadMore();
            }}
            className="ml-1 text-accent underline underline-offset-2"
          >
            点击重试
          </button>
        </div>
      )}

      {!cursor && status === "idle" && (
        <p className="py-6 text-center text-xs text-faint">已经到底了</p>
      )}
    </div>
  );
}
