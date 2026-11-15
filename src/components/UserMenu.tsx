"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { SessionUser } from "@/lib/auth";
import { Icon, type IconName } from "./icons/Icon";
import { Avatar } from "./ui/Avatar";

const LINKS: Array<{ href: string; label: string; icon: IconName }> = [
  { href: "/library/favorites", label: "我的收藏", icon: "bookmark" },
  { href: "/library/watch-later", label: "稍后再看", icon: "clock" },
  { href: "/library/history", label: "观看历史", icon: "history" },
  { href: "/studio", label: "创作中心", icon: "upload" },
  { href: "/settings", label: "账号设置", icon: "settings" },
];

export function UserMenu({ user, avatarUrl }: { user: SessionUser; avatarUrl: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  // 打开后把焦点送进菜单第一项，键盘用户不用再从头 Tab 一遍页头
  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>("a[href], button:not([disabled])")?.focus();
  }, [open]);

  function closeAndReturnFocus() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  async function logout() {
    setBusy(true);
    await fetch("/api/auth/logout", { method: "POST" });
    setOpen(false);
    setBusy(false);
    router.refresh();
    router.push("/");
  }

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        closeAndReturnFocus();
      }}
      onBlur={(event) => {
        // Tab 到菜单之外就收起，避免菜单留在页面上却看不见焦点
        if (!open) return;
        if (rootRef.current?.contains(event.relatedTarget as Node | null)) return;
        setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="account-menu"
        aria-label="账号菜单"
        className="flex min-h-11 min-w-11 items-center justify-center rounded-full border border-line-strong bg-surface p-0.5 transition hover:border-accent"
        title={user.displayName}
      >
        <Avatar name={user.displayName} src={avatarUrl} size={32} />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            ref={panelRef}
            id="account-menu"
            className="glass-strong absolute right-0 z-20 mt-2 w-52 overflow-hidden rounded-xl py-1 shadow-lg"
            style={{ border: "1px solid var(--glass-border)" }}
          >
            <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
              <Avatar name={user.displayName} src={avatarUrl} size={32} />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{user.displayName}</p>
                <p className="truncate text-xs text-muted">@{user.username}</p>
              </div>
            </div>
            <Link
              href={`/u/${user.username}`}
              className="flex min-h-11 items-center gap-2 px-3 text-sm text-ink-soft hover:bg-surface-soft"
              onClick={() => setOpen(false)}
            >
              <Icon name="user" size={16} className="text-muted" />
              个人主页
            </Link>
            {LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="flex min-h-11 items-center gap-2 px-3 text-sm text-ink-soft hover:bg-surface-soft"
                onClick={() => setOpen(false)}
              >
                <Icon name={link.icon} size={16} className="text-muted" />
                {link.label}
              </Link>
            ))}
            <button
              type="button"
              onClick={logout}
              disabled={busy}
              className="flex min-h-11 w-full items-center gap-2 border-t border-line px-3 text-left text-sm text-ink-soft hover:bg-surface-soft disabled:opacity-50"
            >
              <Icon name="logout" size={16} className="text-muted" />
              {busy ? "退出中…" : "退出登录"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
