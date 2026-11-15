"use client";

import { useEffect } from "react";

/**
 * 单条移除后的撤销条：5s 停留，只保留一条。
 * 位置在底部安全区上方，不遮挡播放器控制条。
 */
export function UndoToast({
  message,
  actionLabel = "撤销",
  onAction,
  onDismiss,
}: {
  message: string;
  actionLabel?: string;
  onAction: () => void;
  onDismiss: () => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, 5000);
    return () => window.clearTimeout(timer);
  }, [onDismiss]);

  return (
    <div className="fixed inset-x-0 z-50 flex justify-center px-4" style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)" }}>
      <div
        role="status"
        aria-live="polite"
        className="glass-strong flex items-center gap-3 rounded-md py-2 pl-3 pr-2 text-sm shadow-md"
        style={{ border: "1px solid var(--glass-border)", borderLeft: "2px solid var(--color-accent)" }}
      >
        <span className="text-ink-soft">{message}</span>
        <button
          type="button"
          onClick={onAction}
          className="rounded px-2 py-1 text-sm font-medium text-accent hover:bg-accent-soft"
        >
          {actionLabel}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="关闭提示"
          className="rounded px-1.5 py-1 text-faint transition hover:text-ink"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
