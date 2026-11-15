"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { VideoRow } from "@/components/VideoRow";
import { RowListSkeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { SelectionToolbar } from "@/components/library/SelectionToolbar";
import { UndoToast } from "@/components/ui/UndoToast";
import { Button } from "@/components/ui/Button";
import { ROW_CARD, type LibraryPage, type LibraryVideo } from "@/components/library/types";
import { timeAgo } from "@/lib/format";

const LIMIT = 20;

export function WatchLaterList() {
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
      const res = await fetch(`/api/library/watch-later?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("watch later failed");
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
      const res = await fetch(`/api/library/watch-later?videoId=${encodeURIComponent(video.id)}`, {
        method: "DELETE",
      });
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
      await fetch("/api/library/watch-later", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId: video.id }),
      });
    } finally {
      void load(null, false);
    }
  }

  async function removeSelected() {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBusy(true);
    try {
      // 后端只提供单条删除，批量这里按条循环
      await Promise.all(
        ids.map((id) =>
          fetch(`/api/library/watch-later?videoId=${encodeURIComponent(id)}`, { method: "DELETE" }),
        ),
      );
      setSelected(new Set());
      setConfirming(false);
      await load(null, false);
    } finally {
      setBusy(false);
    }
  }

  // 骨架数量与首屏页容量一致（LIMIT=20）
  if (phase === "loading") return <RowListSkeleton count={LIMIT} />;

  if (phase === "error") {
    return (
      <div className="rounded-[var(--radius-card)] border border-danger/30 bg-danger-soft px-4 py-6 text-center text-sm text-danger">
        稍后再看加载失败。
        <button type="button" onClick={() => void load(null, false)} className="ml-1 underline">
          重试
        </button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <EmptyState
        title="稍后再看是空的"
        hint="在播放页点「稍后再看」，没看完的视频可以先存着。"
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
          共 <span className="tabular-nums text-ink">{total ?? items.length}</span> 条 · 按加入时间倒序
        </p>
        <Button
          size="sm"
          variant={manage ? "primary" : "secondary"}
          onClick={() => {
            setManage((v) => !v);
            setSelected(new Set());
            setConfirming(false);
          }}
        >
          {manage ? "完成" : "管理"}
        </Button>
      </div>

      <ul className="space-y-3">
        {items.map((video, index) => (
          <li key={video.id} className={ROW_CARD}>
            <VideoRow
              video={video}
              priority={index < 4}
              meta={video.savedAt ? `加入于 ${timeAgo(video.savedAt)}` : undefined}
              lead={
                manage ? (
                  <label className="flex h-9 w-6 items-center justify-center">
                    <input
                      type="checkbox"
                      checked={selected.has(video.id)}
                      onChange={() => toggleSelect(video.id)}
                      aria-label={`选择《${video.title}》`}
                      className="h-4 w-4 accent-[var(--color-accent)]"
                    />
                  </label>
                ) : undefined
              }
              action={
                manage ? undefined : (
                  <div className="flex flex-col items-end gap-1.5">
                    <Link
                      href={`/watch/${video.id}`}
                      className="inline-flex h-8 items-center rounded-md bg-accent px-3 text-xs font-medium text-surface transition hover:bg-accent-strong"
                    >
                      继续观看
                    </Link>
                    <button
                      type="button"
                      onClick={() => void removeOne(video)}
                      className="text-2xs text-muted transition hover:text-danger"
                    >
                      移除
                    </button>
                  </div>
                )
              }
            />
          </li>
        ))}
      </ul>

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
          message="已从稍后再看移除"
          onAction={() => void undoRemove()}
          onDismiss={() => setUndo(null)}
        />
      )}
    </div>
  );
}
