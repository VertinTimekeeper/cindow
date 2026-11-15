"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FeedItem, FeedResult } from "@/lib/queries";
import { VideoCard } from "./VideoCard";
import { CARD_GRID, VideoCardSkeleton } from "./ui/Skeleton";
import { EmptyState } from "./ui/EmptyState";
import { FeedRefresher } from "./feed/feed-refresher";

type Props = {
  initial: FeedResult;
  /** 列表查询条件；同名参数用数组表示（如多选标签 tag=a&tag=b） */
  query?: Record<string, string | string[] | undefined>;
  emptyTitle?: string;
  emptyHint?: string;
  /** 空态里的操作出口，例如「清除筛选」 */
  emptyAction?: ReactNode;
};

const GRID = CARD_GRID;

export function VideoFeed({ initial, query, emptyTitle = "这里还没有内容", emptyHint, emptyAction }: Props) {
  const [items, setItems] = useState<FeedItem[]>(initial.items);
  const [cursor, setCursor] = useState<string | null>(initial.nextCursor);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  /** 每次服务端下发的首屏换代 +1，用来丢弃换筛选条件后回来的过期分页 */
  const generationRef = useRef(0);

  // 查询条件固定成字符串，避免每次渲染都触发新的请求
  const baseQuery = useMemo(() => {
    const params = new URLSearchParams();
    Object.entries(query ?? {}).forEach(([k, v]) => {
      if (Array.isArray(v)) v.forEach((item) => item && params.append(k, item));
      else if (v) params.set(k, v);
    });
    return params.toString();
  }, [query]);

  const loadMore = useCallback(async () => {
    if (!cursor || status === "loading") return;
    const generation = generationRef.current;
    setStatus("loading");
    try {
      const params = new URLSearchParams(baseQuery);
      params.set("cursor", cursor);
      const res = await fetch(`/api/videos?${params.toString()}`);
      if (!res.ok) throw new Error("feed request failed");
      const data = (await res.json()) as FeedResult;
      // 筛选条件已换过：这批分页属于上一组条件，直接丢掉
      if (generation !== generationRef.current) return;
      setItems((prev) => [...prev, ...data.items]);
      setCursor(data.nextCursor);
      setStatus("idle");
    } catch {
      if (generation !== generationRef.current) return;
      setStatus("error");
    }
  }, [baseQuery, cursor, status]);

  // router.refresh() 或换筛选条件后服务端会送来新的 initial，用它整页替换：
  // 列表与游标一起重置，绝不会带着旧条件的游标继续翻
  useEffect(() => {
    generationRef.current += 1;
    setItems(initial.items);
    setCursor(initial.nextCursor);
    setStatus("idle");
  }, [initial]);

  // 触底预加载：哨兵进入视口下方 400px 即请求下一页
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
      <>
        <FeedRefresher />
        <EmptyState
          title={emptyTitle}
          hint={emptyHint ?? "换个关键词，或者先去投稿第一个视频。"}
          action={emptyAction}
        />
      </>
    );
  }

  return (
    <div>
      <FeedRefresher />
      <div className={GRID} aria-busy={status === "loading"}>
        {items.map((video, index) => (
          // 只有首屏前 4 张参与 LCP 竞争，后续卡片与分页一律 lazy
          <VideoCard key={video.id} video={video} priority={index < 4} />
        ))}
        {status === "loading" &&
          Array.from({ length: 4 }).map((_, i) => <VideoCardSkeleton key={`sk-${i}`} />)}
      </div>

      {/* 触底自动加载对读屏是不可见的，用一条 live region 说明当前状态 */}
      <p className="sr-only" role="status" aria-live="polite">
        {status === "loading" ? "正在加载更多视频" : ""}
      </p>

      <div ref={sentinelRef} className="h-8" aria-hidden="true" />

      {status === "error" && (
        <div className="py-6 text-center text-sm text-muted" role="alert">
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
        <p className="py-6 text-center text-xs text-faint" role="status">
          已经到底了
        </p>
      )}
    </div>
  );
}
