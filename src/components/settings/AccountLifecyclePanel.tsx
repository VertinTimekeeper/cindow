"use client";

import { useState } from "react";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { DataDeletionNotice } from "@/components/settings/DataDeletionNotice";

const INPUT =
  "h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none transition placeholder:text-faint focus:border-accent";

const PASSWORD_MIN = 8;
const PASSWORD_MAX = 72;

/** 自助改密码：旧密码 + 新密码；成功后服务端删除该用户全部 session，所有设备都需要重新登录 */
export function PasswordChangePanel() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");

    if (newPassword.length < PASSWORD_MIN) {
      setError(`新密码至少 ${PASSWORD_MIN} 位`);
      return;
    }
    if (newPassword.length > PASSWORD_MAX) {
      setError(`新密码不能超过 ${PASSWORD_MAX} 位`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/settings/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "修改失败"));
        return;
      }
      setMessage("密码已修改，所有设备（包括当前设备）都已退出登录。正在跳转到登录页…");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setTimeout(() => window.location.assign("/login"), 1200);
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <h2 className="text-lg font-semibold">修改密码</h2>
      <p className="mt-1 text-xs text-muted">
        需要先验证当前密码。修改成功后，该账号的全部登录会话都会被删除，其他设备需要重新登录。
      </p>

      <form onSubmit={submit} className="mt-4 max-w-[420px] space-y-3">
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">当前密码</span>
          <input
            className={INPUT}
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">新密码（至少 {PASSWORD_MIN} 位）</span>
          <input
            className={INPUT}
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
            minLength={PASSWORD_MIN}
            maxLength={PASSWORD_MAX}
            required
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">确认新密码</span>
          <input
            className={INPUT}
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            minLength={PASSWORD_MIN}
            maxLength={PASSWORD_MAX}
            required
          />
        </label>

        {error && (
          <p className="text-xs text-danger" role="alert" id="password-change-error">
            {error}
          </p>
        )}
        {message && (
          <p className="text-xs text-accent" role="status">
            {message}
          </p>
        )}

        <Button
          type="submit"
          variant="primary"
          disabled={busy || !currentPassword || !newPassword || !confirmPassword}
        >
          {busy ? "修改中…" : "修改密码"}
        </Button>
      </form>
    </section>
  );
}

/**
 * 自助注销账号。
 *
 * 清理范围与保留期严格按 docs/legal/privacy.md §8.3 与 docs/legal/data-compliance.md §6.1：
 * 软删账号行并保留邮箱/用户名；公开内容转墓碑账号；私有子表清空；凭据清除。
 * 文档没有定义冷却期，因此这里直接执行，不提供撤销窗口。
 */
export function DeleteAccountPanel({
  username,
  totpEnabled,
}: {
  username: string;
  totpEnabled: boolean;
}) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [confirmUsername, setConfirmUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const canSubmit =
    Boolean(password) &&
    confirmUsername === username &&
    (!totpEnabled || Boolean(code.trim()));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");
    setBusy(true);
    try {
      const res = await fetch("/api/settings/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, code: code.trim(), confirmUsername }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "注销失败"));
        return;
      }
      setMessage("账号已注销，正在跳转到登录页…");
      setTimeout(() => window.location.assign("/login"), 1200);
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="delete-account"
      className="scroll-mt-24 rounded-[var(--radius-card)] border border-danger/30 bg-surface p-5"
    >
      <h2 className="text-lg font-semibold text-danger">注销账号</h2>
      <div className="mt-3">
        <InlineNotice tone="danger" title="注销立即生效且不可撤销">
          <DataDeletionNotice />
        </InlineNotice>
      </div>

      <form onSubmit={submit} className="mt-4 max-w-[420px] space-y-3">
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">当前密码</span>
          <input
            className={INPUT}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>

        {totpEnabled && (
          <label className="block">
            <span className="mb-1.5 block text-xs text-muted">两步验证码或恢复码</span>
            <input
              className={`${INPUT} font-mono`}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="text"
              autoComplete="one-time-code"
              maxLength={32}
              required
            />
          </label>
        )}

        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">
            输入用户名 <span className="font-mono text-ink">{username}</span> 以确认
          </span>
          <input
            className={INPUT}
            value={confirmUsername}
            onChange={(e) => setConfirmUsername(e.target.value)}
            autoComplete="off"
            required
          />
        </label>

        {error && (
          <p className="text-xs text-danger" role="alert" id="delete-account-error">
            {error}
          </p>
        )}
        {message && (
          <p className="text-xs text-accent" role="status">
            {message}
          </p>
        )}

        <Button type="submit" variant="danger" disabled={busy || !canSubmit}>
          {busy ? "注销中…" : "永久注销账号"}
        </Button>
      </form>
    </section>
  );
}
