"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/Button";

export type SessionListItem = {
  /** 派生标识，不是 Cookie 令牌（见 lib/account-sessions.ts） */
  handle: string;
  createdLabel: string;
  expiresLabel: string;
  current: boolean;
  /** 由 User-Agent 折叠出的设备标签 */
  deviceLabel: string;
  /** 签发时的客户端 IP；历史会话为 null */
  ip: string | null;
};

/**
 * 登录设备（会话）列表。
 * 服务端已把时间格式化成固定时区的字符串，客户端只负责撤销动作，避免水合时 locale/时区不一致。
 */
export function SessionPanel({ initial }: { initial: SessionListItem[] }) {
  const router = useRouter();
  const [sessions, setSessions] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const others = sessions.filter((session) => !session.current);

  async function post(body: Record<string, unknown>): Promise<boolean> {
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/settings/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "操作失败，请稍后重试"));
        return false;
      }
      return true;
    } catch {
      setError("网络异常，请稍后再试");
      return false;
    }
  }

  async function revoke(handle: string) {
    setBusy(handle);
    try {
      if (await post({ action: "revoke", handle })) {
        setSessions((prev) => prev.filter((session) => session.handle !== handle));
        setMessage("该设备已退出登录");
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  async function revokeOthers() {
    setBusy("others");
    try {
      if (await post({ action: "revoke-others" })) {
        setSessions((prev) => prev.filter((session) => session.current));
        setMessage("其他设备已全部退出登录");
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">登录设备</h2>
          <p className="mt-1 text-xs text-muted">
            设备标签与 IP 来自登录请求，仅用于设备管理与安全排查；登录令牌本身不会出现在这里。
          </p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void revokeOthers()}
          disabled={busy !== null || others.length === 0}
        >
          {busy === "others" ? "处理中…" : `退出其他设备（${others.length}）`}
        </Button>
      </div>

      <ul className="mt-4 divide-y divide-line rounded-md border border-line">
        {sessions.map((session) => (
          <li key={session.handle} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 text-sm text-ink">
                <span>{session.deviceLabel}</span>
                <span className="font-mono text-2xs text-faint">{session.handle.slice(0, 6)}</span>
                {session.ip && <span className="font-mono text-2xs text-muted">{session.ip}</span>}
                {session.current && (
                  <span className="rounded-full bg-accent-soft px-2 py-0.5 text-2xs font-medium text-accent-strong">
                    当前设备
                  </span>
                )}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                签发于 {session.createdLabel} · 有效期至 {session.expiresLabel}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void revoke(session.handle)}
              disabled={busy !== null || session.current}
              aria-label={session.current ? "当前设备请使用退出登录" : "撤销该设备"}
            >
              {session.current ? "当前设备" : busy === session.handle ? "撤销中…" : "撤销"}
            </Button>
          </li>
        ))}
        {sessions.length === 0 && <li className="px-3 py-4 text-xs text-muted">没有找到有效会话。</li>}
      </ul>

      {error && (
        <p className="mt-3 text-xs text-danger" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="mt-3 text-xs text-accent" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
