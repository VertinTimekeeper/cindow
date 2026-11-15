"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/InlineNotice";

/** 允许直接粘贴播放页链接，接口只认视频 ID */
function normalizeVideoId(raw: string): string {
  const value = raw.trim();
  const match = value.match(/\/watch\/([^/?#]+)/);
  return match ? match[1] : value;
}

export function TakedownPanel() {
  const router = useRouter();
  const [videoId, setVideoId] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const inputClass =
    "h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none transition focus:border-accent";

  function requestSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");
    // 前端先校验一次，后端 400 仍是最终依据
    if (!normalizeVideoId(videoId)) {
      setError("请填写视频 ID");
      return;
    }
    if (!reason.trim()) {
      setError("下架原因不能为空");
      return;
    }
    setConfirming(true);
  }

  async function submit() {
    const id = normalizeVideoId(videoId);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(`/api/admin/videos/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "下架失败，请稍后重试"));
        setConfirming(false);
        return;
      }

      setMessage(data?.already ? "该视频此前已下架，无需重复操作。" : "已下架，列表已更新。");
      setConfirming(false);
      setVideoId("");
      setReason("");
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <h2 className="text-sm font-semibold">下架视频</h2>
      <p className="mt-1 text-xs text-muted">
        下架是软删：视频从列表、搜索与播放页消失，行保留 30 天供审计。原因必填。
      </p>

      <form onSubmit={requestSubmit} className="mt-4 space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">视频 ID 或播放页链接</span>
          <input
            value={videoId}
            onChange={(e) => setVideoId(e.target.value)}
            maxLength={200}
            placeholder="例如 /watch/abc123 或 abc123"
            className={inputClass}
          />
        </label>

        <label className="block">
          <span className="mb-1.5 flex items-center justify-between text-xs text-muted">
            <span>下架原因</span>
            <span className="tabular-nums">{reason.length}/200</span>
          </span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={200}
            placeholder="写明依据，例如：版权投诉、违规内容"
            className="w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-sm leading-relaxed outline-none transition focus:border-accent"
          />
        </label>

        {confirming ? (
          <div className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2.5 text-xs text-danger">
            <p className="font-medium">确认下架这个视频？</p>
            <p className="mt-1 break-all">
              目标：<span className="font-mono">{normalizeVideoId(videoId)}</span>
              。下架后列表、搜索与播放页都不可见。
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              <Button
                variant="danger"
                size="sm"
                onClick={submit}
                disabled={busy}
                aria-label="确认下架视频"
              >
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
