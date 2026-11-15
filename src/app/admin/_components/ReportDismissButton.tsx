"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/Button";

/**
 * 处置单条举报：忽略（dismissed）或标记已处理（handled）。
 * 用于评论/用户等无法通过「下架视频」处理的对象，以及视频已下架/已软删后新产生的举报。
 * 只改 Report.status，不动被举报内容；动作写审计。
 */
export function ReportDismissButton({
  reportId,
  status = "dismissed",
}: {
  reportId: string;
  status?: "handled" | "dismissed";
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const label = status === "handled" ? "标记已处理" : "忽略";

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "操作失败，请稍后重试"));
        return;
      }
      setMessage(status === "handled" ? "已标记处理。" : "已忽略。");
      setConfirming(false);
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      {confirming ? (
        <>
          <Button variant="secondary" size="sm" onClick={submit} disabled={busy}>
            {busy ? "处理中…" : `确认${label}`}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={busy}>
            取消
          </Button>
        </>
      ) : (
        <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
          {label}
        </Button>
      )}
      {error && (
        <span role="alert" className="text-[11px] text-danger">
          {error}
        </span>
      )}
      {message && (
        <span role="status" className="text-[11px] text-accent-strong">
          {message}
        </span>
      )}
    </div>
  );
}
