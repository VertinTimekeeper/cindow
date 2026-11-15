"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorMessage } from "@/lib/errors";

/**
 * 作者删除自己的稿件：二次确认后调 DELETE /api/videos/[id]。
 * 接口只做软删（tombstone），媒体文件与数据行由运维任务按 30 天周期清理，
 * 所以文案不承诺「立刻删除文件」，也不提供站内恢复。
 */
export function DeleteVideoButton({
  videoId,
  title,
  redirectTo = "/studio",
}: {
  videoId: string;
  title: string;
  redirectTo?: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const confirmRef = useRef<HTMLButtonElement>(null);

  // 展开确认后把焦点移到「确认删除」，键盘用户不用再 Tab 一轮
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/videos/${videoId}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "删除失败，请稍后重试"));
        return;
      }
      router.replace(redirectTo);
      router.refresh();
    } catch {
      setError("网络异常，删除失败");
    } finally {
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="inline-flex min-h-11 items-center rounded-lg border border-line-strong bg-surface px-4 text-sm text-ink-soft transition hover:border-danger hover:text-danger"
      >
        删除稿件
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs leading-relaxed text-muted">
        确认删除「{title}」？删除后全站立即不可见，站内无法恢复；数据行标记为已删除，30 天内由运维清理任务连同媒体文件一并清除。
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          ref={confirmRef}
          type="button"
          onClick={remove}
          disabled={busy}
          className="inline-flex min-h-11 items-center rounded-lg bg-danger px-4 text-sm text-on-danger transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "删除中…" : "确认删除"}
        </button>
        <button
          type="button"
          onClick={() => {
            setConfirming(false);
            setError("");
          }}
          disabled={busy}
          className="inline-flex min-h-11 items-center rounded-lg border border-line bg-surface px-4 text-sm text-ink-soft transition hover:border-line-strong disabled:opacity-50"
        >
          取消
        </button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
