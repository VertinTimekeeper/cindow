"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/Button";
import { TAKEDOWN_REASONS, type TakedownReason } from "../_lib/reasons";

/**
 * 单条视频的治理操作：下架（isHidden=true）与恢复（isHidden=false）。
 *
 * 取舍：
 * - 下架走 isHidden 而不是软删：作者创作中心仍能看到「已被管理员下架」，也允许管理员一键恢复；
 *   软删是不可恢复的 tombstone，只留给作者自助删除 / 运维清理。
 * - 下架原因必填（四选一），内部备注选填且不展示给作者；两者都写进 JSONL 审计。
 * - 前端先校验一次，服务端 PATCH 仍是最终判据（枚举、404、403 都在服务端再查）。
 */
export function ModerationActions({
  videoId,
  action,
}: {
  videoId: string;
  action: "hide" | "restore";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<TakedownReason>("violation");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const inputClass =
    "h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs outline-none transition focus:border-accent";

  async function submit() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(`/api/admin/videos/${encodeURIComponent(videoId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "hide"
            ? { action, reason, note: note.trim() || undefined }
            : { action, note: note.trim() || undefined },
        ),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "操作失败，请稍后重试"));
        return;
      }
      if (data?.unchanged) {
        setMessage("状态未变化。");
      } else if (action === "hide") {
        const handled = Number(data?.handledReports ?? 0);
        setMessage(handled > 0 ? `已下架，同时处理了 ${handled} 条待处理举报。` : "已下架。");
      } else {
        setMessage("已恢复。");
      }
      setOpen(false);
      setNote("");
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0">
      <Button
        variant={action === "hide" ? "danger" : "secondary"}
        size="sm"
        onClick={() => setOpen((value) => !value)}
        disabled={busy}
        aria-expanded={open}
      >
        {action === "hide" ? "下架" : "恢复"}
      </Button>

      {open && (
        <div className="mt-2 w-[min(320px,100%)] rounded-md border border-line bg-surface-soft p-3 text-xs">
          {action === "hide" ? (
            <>
              <p className="text-danger">
                这不是「不公开列表」：下架后直链也会 404，且只有管理员能恢复。
              </p>
              <label className="mt-2 block">
                <span className="mb-1 block text-muted">下架原因（必填）</span>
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
            </>
          ) : (
            <p className="text-ink-soft">恢复后视频会重新出现在列表与搜索中。</p>
          )}

          <label className="mt-2 block">
            <span className="mb-1 flex items-center justify-between text-muted">
              <span>内部备注（选填，不展示给作者）</span>
              <span className="tabular-nums">{note.length}/200</span>
            </span>
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={2}
              maxLength={200}
              className="w-full resize-y rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs leading-relaxed outline-none transition focus:border-accent"
              placeholder={action === "hide" ? "例如：版权投诉，工单 #123" : "例如：申诉通过"}
            />
          </label>

          <div className="mt-2.5 flex items-center gap-2">
            <Button variant={action === "hide" ? "danger" : "primary"} size="sm" onClick={submit} disabled={busy}>
              {busy ? "处理中…" : action === "hide" ? "确认下架" : "确认恢复"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)} disabled={busy}>
              取消
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-1.5 text-[11px] text-danger">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mt-1.5 text-[11px] text-accent-strong">
          {message}
        </p>
      )}
    </div>
  );
}
