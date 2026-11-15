"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { VideoCard } from "@/components/VideoCard";
import { CARD_GRID, VideoGridSkeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { SelectionToolbar } from "@/components/library/SelectionToolbar";
import { UndoToast } from "@/components/ui/UndoToast";
import { Button } from "@/components/ui/Button";
import type { LibraryPage, LibraryVideo } from "@/components/library/types";

const LIMIT = 24;

export function FavoritesGrid() {
  const [items, setItems] = useState<LibraryVideo[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [phase, setPhase] = useState<"loading" | "idle" | "error">("loading");
  const [manage, setManage] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<LibraryVideo | null>(null);

  const load = useCallback(async (next: string | null, append: boolean) => {
    setPhase(append ? "idle" : "loading");
    try {
      const params = new URLSearchParams({ limit: String(LIMIT) });
      if (next) params.set("cursor", next);
      const res = await fetch(`/api/library/favorites?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("favorites failed");
      const data = (await res.json()) as LibraryPage;
      setItems((prev) => (append ? [...prev, ...data.items] : data.items));
      setTotal(data.total);
      setCursor(data.nextCursor);
      setPhase("idle");
    } catch {
      setPhase("error");
    }
  }, []);

  useEffect(() => {
    void load(null, false);
  }, [load]);

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function removeOne(video: LibraryVideo) {
    setItems((prev) => prev.filter((v) => v.id !== video.id));
    setTotal((n) => (n === null ? n : Math.max(0, n - 1)));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(video.id);
      return next;
    });

    try {
      const res = await fetch(`/api/videos/${video.id}/favorite`, { method: "DELETE" });
      if (!res.ok) throw new Error("remove failed");
      setUndo(video);
    } catch {
      void load(null, false);
    }
  }

  async function undoRemove() {
    const video = undo;
    setUndo(null);
    if (!video) return;
    try {
      await fetch(`/api/videos/${video.id}/favorite`, { method: "POST" });
    } finally {
      // 重新读第一页，收藏时间与总数都以服务端为准
      void load(null, false);
    }
  }

  async function removeSelected() {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBusy(true);
    try {
      await Promise.all(
        ids.map((id) => fetch(`/api/videos/${id}/favorite`, { method: "DELETE" })),
      );
      setSelected(new Set());
      setConfirming(false);
      await load(null, false);
    } finally {
      setBusy(false);
    }
  }

  // 骨架数量与首屏页容量一致（LIMIT=24），避免先出现 8 个占位再跳到一整屏
  if (phase === "loading") return <VideoGridSkeleton count={LIMIT} />;

  if (phase === "error") {
    return (
      <div className="rounded-[var(--radius-card)] border border-danger/30 bg-danger-soft px-4 py-6 text-center text-sm text-danger">
        收藏列表加载失败。
        <button type="button" onClick={() => void load(null, false)} className="ml-1 underline">
          重试
        </button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <EmptyState
        title="还没有收藏"
        hint="在播放页点「收藏」，视频会按收藏时间倒序出现在这里。"
        action={
          <Link href="/" className="text-sm text-accent hover:underline">
            去首页看看
          </Link>
        }
      />
    );
  }

  const allSelected = items.every((v) => selected.has(v.id));

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          共 <span className="tabular-nums text-ink">{total ?? items.length}</span> 个收藏 · 按收藏时间倒序
        </p>
        <Button size="sm" variant={manage ? "primary" : "secondary"} onClick={() => {
          setManage((v) => !v);
          setSelected(new Set());
          setConfirming(false);
        }}>
          {manage ? "完成" : "管理"}
        </Button>
      </div>

      <div className={CARD_GRID}>
        {items.map((video, index) => (
          <VideoCard
            key={video.id}
            video={video}
            priority={index < 4}
            manage={manage}
            selected={selected.has(video.id)}
            onToggle={toggleSelect}
          />
        ))}
      </div>

      {manage && (
        <SelectionToolbar
          selectedCount={selected.size}
          pageCount={items.length}
          confirming={confirming}
          busy={busy}
          onSelectAll={() => setSelected(new Set(allSelected ? [] : items.map((v) => v.id)))}
          onClear={() => setSelected(new Set())}
          onAskRemove={() => setConfirming(true)}
          onConfirmRemove={() => void removeSelected()}
          onCancelConfirm={() => setConfirming(false)}
        />
      )}

      {cursor && !manage && (
        <div className="mt-6 text-center">
          <Button onClick={() => void load(cursor, true)}>加载更多</Button>
        </div>
      )}

      {undo && (
        <UndoToast
          message="已取消收藏"
          onAction={() => void undoRemove()}
          onDismiss={() => setUndo(null)}
        />
      )}
    </div>
  );
}
