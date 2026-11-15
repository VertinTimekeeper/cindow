"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { TAKEDOWN_REASONS, type TakedownReason } from "../_lib/reasons";

/** 允许粘贴播放页链接，服务端只认视频 ID */
function normalizeVideoId(raw: string): string {
  const value = raw.trim();
  const match = value.match(/\/watch\/([^/?#]+)/);
  return match ? match[1] : value;
}

/**
 * 手动下架：没有举报记录时也能按视频 ID 处置。
 * 与举报队列里的下架共用同一个 PATCH /api/admin/videos/[id]，
 * 原因枚举、审计与「同时处理待处理举报」的行为完全一致。
 */
export function ManualTakedownForm() {
  const router = useRouter();
  const [videoId, setVideoId] = useState("");
  const [reason, setReason] = useState<TakedownReason>("violation");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const inputClass =
    "h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none transition focus:border-accent";

  function requestSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!normalizeVideoId(videoId)) {
      setError("请填写视频 ID");
      return;
    }
    setConfirming(true);
  }

  async function submit() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(
        `/api/admin/videos/${encodeURIComponent(normalizeVideoId(videoId))}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "hide", reason, note: note.trim() || undefined }),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "下架失败，请稍后重试"));
        return;
      }
      setMessage(data?.unchanged ? "该视频此前已下架。" : "已下架，列表已更新。");
      setConfirming(false);
      setVideoId("");
      setNote("");
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <h2 className="text-sm font-semibold">手动下架</h2>
      <p className="mt-1 text-xs text-muted">
        下架只改可见性（isHidden），作者创作中心仍能看到「已被管理员下架」，可在此页恢复。
      </p>

      <form onSubmit={requestSubmit} className="mt-4 space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">视频 ID 或播放页链接</span>
          <input
            value={videoId}
            onChange={(event) => setVideoId(event.target.value)}
            maxLength={200}
            placeholder="例如 /watch/abc123 或 abc123"
            className={inputClass}
          />
        </label>

        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">下架原因</span>
          <select
            value={reason}
            onChange={(event) => setReason(event.target.value as TakedownReason)}
            className={inputClass}
          >
            {TAKEDOWN_REASONS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="mb-1.5 flex items-center justify-between text-xs text-muted">
            <span>内部备注（选填，不展示给作者）</span>
            <span className="tabular-nums">{note.length}/200</span>
          </span>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            maxLength={200}
            placeholder="例如：版权投诉，工单 #123"
            className="w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-sm leading-relaxed outline-none transition focus:border-accent"
          />
        </label>

        {confirming ? (
          <div className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2.5 text-xs text-danger">
            <p className="font-medium">确认下架这个视频？</p>
            <p className="mt-1 break-all">
              目标：<span className="font-mono">{normalizeVideoId(videoId)}</span>
              。下架后全站列表与搜索不再出现，播放地址返回 404。
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              <Button variant="danger" size="sm" onClick={submit} disabled={busy}>
                {busy ? "下架中…" : "确认下架"}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={busy}>
                取消
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="submit"
            disabled={busy}
            className="btn-primary h-11 w-full rounded-md px-4 text-sm font-medium transition disabled:opacity-50"
          >
            下架
          </button>
        )}

        {error && (
          <div role="alert">
            <InlineNotice tone="danger" title="下架失败">
              {error}
            </InlineNotice>
          </div>
        )}
        {message && (
          <div role="status">
            <InlineNotice tone="success">{message}</InlineNotice>
          </div>
        )}
      </form>
    </section>
  );
}
