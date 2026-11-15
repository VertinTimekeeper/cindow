import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { EmptyState } from "@/components/ui/EmptyState";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { StatusPill } from "@/components/ui/StatusPill";
import { Avatar } from "@/components/ui/Avatar";
import { timeAgo } from "@/lib/format";
import { UserMfaReset } from "../_components/UserMfaReset";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "用户" };

const DATE_TIME = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

type PageProps = {
  searchParams: Promise<{ q?: string | string[] }>;
};

function firstValue(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 用户列表（只读）+ 站内「重置两步验证」。
 *
 * - 建号 / 改密 / 重发恢复码不开放 HTTP 入口，仍走服务器本地脚本（C18）。
 * - 站内只保留 MFA 应急重置一个写操作，接口自己校验 ADMIN、禁止重置自己、要求原因与用户名确认。
 * - 列表包含已注销行（用于追责），但注销行不能执行任何操作。
 */
export default async function AdminUsersPage({ searchParams }: PageProps) {
  const viewer = await getCurrentUser();
  const raw = await searchParams;
  const q = firstValue(raw.q).slice(0, 80);

  const users = await prisma.user.findMany({
    where: q
      ? {
          OR: [
            { username: { contains: q, mode: "insensitive" } },
            { displayName: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
          ],
        }
      : {},
    orderBy: [{ isDeleted: "asc" }, { createdAt: "desc" }],
    take: 50,
    select: {
      id: true,
      username: true,
      displayName: true,
      email: true,
      role: true,
      totpEnabled: true,
      recoveryCodeHashes: true,
      mfaLockedUntil: true,
      isDeleted: true,
      createdAt: true,
      _count: { select: { videos: true, sessions: true, comments: true } },
    },
  });

  const now = Date.now();

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-ink">用户</h2>
          <p className="mt-1 text-xs text-muted">
            只读列表，最多 50 条；用用户名 / 昵称 / 邮箱缩小范围。建号与改密走服务器本地脚本，不在站内开放。
          </p>
        </div>
      </div>

      <form action="/admin/users" method="get" className="mt-4 flex flex-wrap items-center gap-2">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="用户名 / 昵称 / 邮箱"
          className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-sm outline-none transition focus:border-accent sm:max-w-[320px]"
        />
        <button
          type="submit"
          className="h-10 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink-soft transition hover:border-accent hover:text-accent"
        >
          搜索
        </button>
        {q && (
          <Link href="/admin/users" className="text-xs text-muted hover:text-accent">
            清除
          </Link>
        )}
      </form>

      {users.length === 0 ? (
        <div className="mt-4">
          <EmptyState title="没有匹配的用户" hint="换一个用户名、昵称或邮箱再试。" />
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
          {users.map((user) => {
            const locked = user.mfaLockedUntil ? user.mfaLockedUntil.getTime() > now : false;
            return (
              <li key={user.id} className="p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <Avatar name={user.displayName} size={32} />
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm text-ink">
                        <span className="truncate">{user.displayName}</span>
                        <span className="truncate text-xs text-muted">@{user.username}</span>
                        {user.role === "ADMIN" && (
                          <StatusPill tone="danger" icon="shield">
                            ADMIN
                          </StatusPill>
                        )}
                        {user.isDeleted && <StatusPill tone="warn">已注销</StatusPill>}
                        {locked && (
                          <StatusPill tone="danger">
                            两步验证锁定至 {DATE_TIME.format(user.mfaLockedUntil!)}
                          </StatusPill>
                        )}
                      </p>
                      <p className="mt-1 truncate text-xs text-muted">{user.email}</p>
                      <p className="mt-1 text-[11px] text-muted">
                        稿件 {user._count.videos} · 评论 {user._count.comments} · 会话 {user._count.sessions} ·
                        注册于 {DATE_TIME.format(user.createdAt)}（{timeAgo(user.createdAt)}）
                      </p>
                      <p className="mt-1 text-[11px] text-ink-soft">
                        两步验证：{user.totpEnabled ? "已开启" : "未开启"}
                        {user.totpEnabled && ` · 剩余恢复码 ${user.recoveryCodeHashes.length}`}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-start gap-1.5">
                    {user.isDeleted ? (
                      <span className="text-[11px] text-faint">已注销账号不可操作</span>
                    ) : user.id === viewer?.id ? (
                      <span className="text-[11px] text-faint">不能在这里重置自己</span>
                    ) : (
                      <UserMfaReset username={user.username} />
                    )}
                    <p className="break-all font-mono text-[11px] text-faint">{user.id}</p>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-4">
        <InlineNotice title="为什么没有「封禁 / 改密 / 删除用户」">
          这些动作需要新增模型字段或独立流程（如封禁原因、申诉、账号生命周期），目前由服务器脚本
          <code className="mx-1 font-mono">scripts/admin-create-user.ts</code>
          与账号生命周期接口完成；站内暂不开放，避免出现没有审计与申诉路径的破坏性按钮。
        </InlineNotice>
      </div>
    </div>
  );
}
