"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/Button";

/**
 * 站内「重置他人两步验证」（C11）。
 *
 * 接口 POST /api/admin/users/[username]/mfa/reset 已存在，要求：
 * - 仅 ADMIN；禁止重置自己（本人丢失验证器只能上服务器跑 scripts/reset-mfa.ts）；
 * - 必须填原因，并把目标用户名原样回填到 confirmUsername 防误选。
 * 重置会清空密钥与恢复码，并撤销该用户全部会话。
 */
export function UserMfaReset({
  username,
  disabledReason,
}: {
  username: string;
  disabledReason?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmUsername, setConfirmUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const inputClass =
    "h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs outline-none transition focus:border-accent";

  async function submit() {
    if (!reason.trim()) {
      setError("必须填写重置原因");
      return;
    }
    if (confirmUsername !== username) {
      setError("请把目标用户名原样填入确认框");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(username)}/mfa/reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim(), confirmUsername }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "重置失败，请稍后重试"));
        return;
      }
      const revoked = Number(data?.sessionsRevoked ?? 0);
      setMessage(
        data?.changed
          ? `已重置两步验证，撤销 ${revoked} 个会话。`
          : "该账号本就没有开启两步验证，已清理残留数据。",
      );
      setOpen(false);
      setReason("");
      setConfirmUsername("");
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  if (disabledReason) {
    return <span className="text-[11px] text-faint">{disabledReason}</span>;
  }

  return (
    <div className="min-w-0">
      <Button
        variant="secondary"
        size="sm"
        onClick={() => setOpen((value) => !value)}
        disabled={busy}
        aria-expanded={open}
      >
        重置两步验证
      </Button>

      {open && (
        <div className="mt-2 w-[min(320px,100%)] rounded-md border border-line bg-surface-soft p-3 text-xs">
          <p className="text-danger">重置会清空密钥与恢复码，并强制该用户所有设备重新登录。</p>
          <label className="mt-2 block">
            <span className="mb-1 block text-muted">重置原因（必填，写入审计）</span>
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={2}
              maxLength={200}
              className="w-full resize-y rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs leading-relaxed outline-none transition focus:border-accent"
              placeholder="例如：电话核实身份后，用户丢失验证器"
            />
          </label>
          <label className="mt-2 block">
            <span className="mb-1 block text-muted">
              输入 <span className="font-mono text-ink">{username}</span> 确认
            </span>
            <input
              value={confirmUsername}
              onChange={(event) => setConfirmUsername(event.target.value)}
              className={inputClass}
              autoComplete="off"
            />
          </label>
          <div className="mt-2.5 flex items-center gap-2">
            <Button variant="danger" size="sm" onClick={submit} disabled={busy}>
              {busy ? "重置中…" : "确认重置"}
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
