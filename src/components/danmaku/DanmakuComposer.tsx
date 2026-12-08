"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DANMAKU_MAX_LENGTH, danmakuTextLength, type DanmakuItem } from "@/lib/danmaku";
import { apiErrorMessage } from "@/lib/errors";
import { formatDuration } from "@/lib/format";
import { getDanmakuFeed } from "./feed";

/**
 * 弹幕发送框：独立于播放器控件，暂停时也能发。
 * 显示当前时间点与字数，成功后把新弹幕直接塞进共享分段缓存，
 * 渲染层下一次推进（或订阅回调）就会立刻把它上屏，不需要重新请求接口。
 */

export type DanmakuComposerProps = {
  videoId: string;
  /** 当前播放时间（秒），也是这条弹幕的 timeSec */
  currentTime: number;
  /** 是否登录；未登录只展示登录入口 */
  canSend: boolean;
  onSent?: (item: DanmakuItem) => void;
  className?: string;
};

type Status = { tone: "ok" | "error"; text: string };

export function DanmakuComposer({
  videoId,
  currentTime,
  canSend,
  onSent,
  className,
}: DanmakuComposerProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  // 只保留本次刚发出的一条：删除接口按 id 生效，更早的弹幕没有自助入口
  const [lastSent, setLastSent] = useState<DanmakuItem | null>(null);
  const [revoking, setRevoking] = useState(false);

  // 切换视频后旧弹幕不再属于当前播放器，撤回入口要清掉
  useEffect(() => {
    setLastSent(null);
  }, [videoId]);

  const length = danmakuTextLength(text);
  const trimmed = text.trim();
  const timeLabel = formatDuration(currentTime);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!trimmed || sending) return;
    if (danmakuTextLength(trimmed) > DANMAKU_MAX_LENGTH) {
      setStatus({ tone: "error", text: `弹幕最多 ${DANMAKU_MAX_LENGTH} 个字` });
      return;
    }

    setSending(true);
    setStatus(null);
    try {
      const res = await fetch("/api/danmaku", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId, content: trimmed, timeSec: currentTime }),
      });
      const data = (await res.json().catch(() => null)) as { item?: DanmakuItem } | null;

      if (!res.ok || !data?.item) {
        setStatus({ tone: "error", text: apiErrorMessage(data, "发送失败，稍后再试") });
        return;
      }

      getDanmakuFeed(videoId).insertLocal(data.item);
      setText("");
      setLastSent(data.item);
      setStatus({ tone: "ok", text: `已在 ${timeLabel} 发出` });
      onSent?.(data.item);
    } catch {
      setStatus({ tone: "error", text: "网络异常，稍后再试" });
    } finally {
      setSending(false);
    }
  }

  async function revoke() {
    if (!lastSent || revoking) return;
    setRevoking(true);
    try {
      const res = await fetch(`/api/danmaku/${encodeURIComponent(lastSent.id)}`, { method: "DELETE" });
      const data = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) {
        setStatus({ tone: "error", text: apiErrorMessage(data, "删除失败，稍后再试") });
        return;
      }
      getDanmakuFeed(videoId).remove(lastSent.id);
      setLastSent(null);
      setStatus({ tone: "ok", text: "已删除刚发送的弹幕" });
    } catch {
      setStatus({ tone: "error", text: "网络异常，稍后再试" });
    } finally {
      setRevoking(false);
    }
  }

  return (
    <form onSubmit={submit} className={className}>
      <div className="flex items-center gap-2">
        <input
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (status?.tone === "error") setStatus(null);
          }}
          maxLength={DANMAKU_MAX_LENGTH}
          disabled={!canSend || sending}
          placeholder={canSend ? `在 ${timeLabel} 处发一条弹幕` : "登录后可发送弹幕"}
          aria-label="弹幕内容"
          aria-invalid={status?.tone === "error"}
          className="h-11 min-w-0 flex-1 rounded-full border border-line bg-surface px-3.5 text-sm outline-none transition focus:border-accent disabled:cursor-not-allowed disabled:bg-paper disabled:text-faint"
        />
        {canSend ? (
          <button
            type="submit"
            disabled={sending || !trimmed}
            className="btn-primary h-11 shrink-0 rounded-md px-4 text-sm transition disabled:opacity-40"
          >
            {sending ? "发送中" : "发送"}
          </button>
        ) : (
          <Link
            href={`/login?next=${encodeURIComponent(`/watch/${videoId}`)}`}
            className="flex h-11 shrink-0 items-center rounded-full border border-line bg-surface px-4 text-sm text-ink-soft hover:border-line-strong"
          >
            登录
          </Link>
        )}
      </div>

      <div className="mt-1 flex items-center justify-between px-1 text-2xs text-muted">
        <span className="tabular-nums">
          {canSend ? `发送于 ${timeLabel}` : "弹幕仅登录后可见、可发"}
          <span
            role="status"
            aria-live="polite"
            className={status?.tone === "error" ? "ml-2 text-danger" : "ml-2 text-accent"}
          >
            {status?.text ?? ""}
          </span>
          {lastSent ? (
            <button
              type="button"
              onClick={revoke}
              disabled={revoking}
              title="删除刚发送的弹幕"
              className="ml-2 underline decoration-dotted underline-offset-2 transition hover:text-danger disabled:opacity-40"
            >
              {revoking ? "删除中" : "删除"}
            </button>
          ) : null}
        </span>
        <span className="tabular-nums">
          {length}/{DANMAKU_MAX_LENGTH}
        </span>
      </div>
    </form>
  );
}
