"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { VideoRow } from "@/components/VideoRow";
import { RowListSkeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { SelectionToolbar } from "@/components/library/SelectionToolbar";
import { UndoToast } from "@/components/ui/UndoToast";
import { Button } from "@/components/ui/Button";
import { ROW_CARD, type LibraryPage, type LibraryVideo } from "@/components/library/types";
import { formatDuration } from "@/lib/format";

const LIMIT = 30;

type HistoryFilter = "all" | "unfinished";

export function HistoryList() {
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [items, setItems] = useState<LibraryVideo[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [phase, setPhase] = useState<"loading" | "idle" | "error">("loading");
  const [historyEnabled, setHistoryEnabled] = useState<boolean | null>(null);
  const [manage, setManage] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<LibraryVideo | null>(null);

  // 历史开关关掉时列表接口直接返回空数组，界面要能解释「为什么是空的」
  useEffect(() => {
    void fetch("/api/settings/preferences", { cache: "no-store" })
      .then(async (res) =>
        res.ok ? ((await res.json()) as { preferences: { historyEnabled: boolean } }).preferences : null,
      )
      .then((prefs) => {
        if (prefs) setHistoryEnabled(prefs.historyEnabled);
      })
      .catch(() => {});
  }, []);

  const load = useCallback(
    async (next: string | null, append: boolean, mode: HistoryFilter) => {
      setPhase(append ? "idle" : "loading");
      try {
        const params = new URLSearchParams({ limit: String(LIMIT) });
        if (next) params.set("cursor", next);
        if (mode === "unfinished") params.set("filter", "unfinished");
        const res = await fetch(`/api/library/history?${params.toString()}`, { cache: "no-store" });
        if (!res.ok) throw new Error("history failed");
        const data = (await res.json()) as LibraryPage;
        setItems((prev) => (append ? [...prev, ...data.items] : data.items));
        setTotal(data.total);
        setCursor(data.nextCursor);
        setPhase("idle");
      } catch {
        setPhase("error");
      }
    },
    [],
  );

  useEffect(() => {
    setSelected(new Set());
    void load(null, false, filter);
  }, [filter, load]);

  const groups = useMemo(() => groupByDay(items), [items]);
  // 分组渲染也要按整体顺序取前 4 条给 priority，只让首屏封面参与 LCP 竞争
  const priorityIds = useMemo(() => new Set(items.slice(0, 4).map((item) => item.id)), [items]);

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
      const res = await fetch(`/api/library/history?videoId=${encodeURIComponent(video.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("remove failed");
      setUndo(video);
    } catch {
      void load(null, false, filter);
    }
  }

  /**
   * 历史没有「恢复」接口，撤销靠重新写一次进度：
   * PUT /api/videos/[id]/progress 会把这条记录 upsert 回来，进度值就是删除时的值。
   */
  async function undoRemove() {
    const video = undo;
    setUndo(null);
    if (!video) return;
    try {
      await fetch(`/api/videos/${video.id}/progress`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ progressSec: video.progressSec ?? 0 }),
      });
    } finally {
      void load(null, false, filter);
    }
  }

  async function removeSelected() {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBusy(true);
    try {
      await Promise.all(
        ids.map((id) =>
          fetch(`/api/library/history?videoId=${encodeURIComponent(id)}`, { method: "DELETE" }),
        ),
      );
      setSelected(new Set());
      setConfirming(false);
      await load(null, false, filter);
    } finally {
      setBusy(false);
    }
  }

  async function clearAll() {
    setBusy(true);
    try {
      await fetch("/api/library/history?all=1", { method: "DELETE" });
      setClearing(false);
      await load(null, false, filter);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {(["all", "unfinished"] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            aria-pressed={filter === key}
            className={`inline-flex h-7 items-center rounded-full border px-3 text-xs transition ${
              filter === key
                ? "border-accent bg-accent text-surface"
                : "border-line-strong bg-surface text-ink-soft hover:border-accent hover:text-accent"
            }`}
          >
            {key === "all" ? "全部" : "未看完"}
          </button>
        ))}

        <span className="text-xs text-muted">
          共 <span className="tabular-nums text-ink">{total ?? items.length}</span> 条 · 只对自己可见
        </span>

        <div className="ml-auto flex gap-2">
          <Button
            size="sm"
            variant={manage ? "primary" : "secondary"}
            onClick={() => {
              setManage((v) => !v);
              setSelected(new Set());
              setConfirming(false);
              setClearing(false);
            }}
          >
            {manage ? "完成" : "管理"}
          </Button>
          {items.length > 0 && !manage && (
            <Button size="sm" variant="secondary" onClick={() => setClearing(true)}>
              清空历史
            </Button>
          )}
        </div>
      </div>

      {clearing && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">
          确认清空全部观看历史？清空后无法撤销。
          <div className="ml-auto flex gap-2">
            <Button size="sm" onClick={() => setClearing(false)} disabled={busy}>
              取消
            </Button>
            <Button size="sm" variant="danger" onClick={() => void clearAll()} disabled={busy}>
              {busy ? "清空中…" : "确认清空"}
            </Button>
          </div>
        </div>
      )}

      {historyEnabled === false && (
        <div className="mb-4">
          <InlineNotice tone="warn" title="观看历史已关闭">
            你在设置里关掉了「记录观看历史」，所以这里不会显示新记录（旧记录仍保留在库中，重新打开开关后会恢复显示）。
            到{" "}
            <Link href="/settings/privacy" className="underline">
              设置 · 隐私
            </Link>{" "}
            可以重新打开。
          </InlineNotice>
        </div>
      )}

      {/* 骨架数量与首屏页容量一致（LIMIT=30） */}
      {phase === "loading" && <RowListSkeleton count={LIMIT} />}

      {phase === "error" && (
        <div className="rounded-[var(--radius-card)] border border-danger/30 bg-danger-soft px-4 py-6 text-center text-sm text-danger">
          观看历史加载失败。
          <button type="button" onClick={() => void load(null, false, filter)} className="ml-1 underline">
            重试
          </button>
        </div>
      )}

      {phase === "idle" && items.length === 0 && (
        <EmptyState
          title={filter === "unfinished" ? "没有未看完的视频" : "还没有观看记录"}
          hint={
            filter === "unfinished"
              ? "进度低于 95% 的视频才会出现在这里。"
              : "看过的视频会按时间出现在这里，最多保留最近的记录。"
          }
          action={
            filter === "all" ? (
              <Link href="/" className="text-sm text-accent hover:underline">
                去首页看看
              </Link>
            ) : (
              <button type="button" onClick={() => setFilter("all")} className="text-sm text-accent hover:underline">
                看全部历史
              </button>
            )
          }
        />
      )}

      {phase === "idle" && items.length > 0 && (
        <div className="space-y-6">
          {groups.map((group) => (
            <section key={group.label}>
              <h2 className="mb-2 text-sm font-semibold text-ink-soft">{group.label}</h2>
              <ul className="space-y-3">
                {group.items.map((video) => (
                  <li key={video.id} className={ROW_CARD}>
                    <VideoRow
                      video={video}
                      priority={priorityIds.has(video.id)}
                      progressSec={video.progressSec}
                      meta={
                        typeof video.progressSec === "number"
                          ? `看到 ${formatDuration(video.progressSec)} / ${formatDuration(video.durationSec)}`
                          : undefined
                      }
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
            </section>
          ))}
        </div>
      )}

      {manage && (
        <SelectionToolbar
          selectedCount={selected.size}
          pageCount={items.length}
          confirming={confirming}
          busy={busy}
          onSelectAll={() => setSelected(new Set(items.every((v) => selected.has(v.id)) ? [] : items.map((v) => v.id)))}
          onClear={() => setSelected(new Set())}
          onAskRemove={() => setConfirming(true)}
          onConfirmRemove={() => void removeSelected()}
          onCancelConfirm={() => setConfirming(false)}
        />
      )}

      {cursor && !manage && (
        <div className="mt-6 text-center">
          <Button onClick={() => void load(cursor, true, filter)}>加载更多</Button>
        </div>
      )}

      {undo && (
        <UndoToast
          message="已从历史移除"
          onAction={() => void undoRemove()}
          onDismiss={() => setUndo(null)}
        />
      )}
    </div>
  );
}

type Group = { label: string; items: LibraryVideo[] };

/** 按今天 / 昨天 / 更早分组；同一天内保持接口给的 updatedAt 倒序 */
function groupByDay(items: LibraryVideo[]): Group[] {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const startOfYesterday = new Date(startOfToday);
  startOfYesterday.setDate(startOfYesterday.getDate() - 1);

  const groups: Group[] = [
    { label: "今天", items: [] },
    { label: "昨天", items: [] },
    { label: "更早", items: [] },
  ];

  for (const item of items) {
    const at = item.watchedAt ? new Date(item.watchedAt).getTime() : 0;
    if (at >= startOfToday.getTime()) groups[0].items.push(item);
    else if (at >= startOfYesterday.getTime()) groups[1].items.push(item);
    else groups[2].items.push(item);
  }

  return groups.filter((g) => g.items.length > 0);
}
