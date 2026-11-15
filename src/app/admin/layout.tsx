import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { TabNav } from "@/components/ui/TabNav";
import { StatusPill } from "@/components/ui/StatusPill";

export const dynamic = "force-dynamic";

/**
 * 管理后台外壳与唯一的页面级闸门。
 *
 * 口径（ui-spec §3.11 / F15）：未登录跳登录页，已登录但不是 ADMIN 一律 notFound()，
 * 不渲染「无权限」也不区分后台是否存在。
 * 这里只守页面；每个 /api/admin 路由还要各自 requireAdmin()，不能只靠页面不显示入口。
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login?next=%2Fadmin");
  if (viewer.role !== "ADMIN") notFound();

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-2xs font-medium uppercase tracking-[0.14em] text-gold">Admin</span>
            <h1 className="text-2xl font-semibold text-ink">管理后台</h1>
            <StatusPill tone="danger" icon="shield">
              仅管理员
            </StatusPill>
          </div>
          <p className="mt-2 text-xs text-muted">
            当前管理员 {viewer.displayName} · @{viewer.username}
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center text-xs text-muted transition hover:text-accent"
        >
          回到站点
        </Link>
      </header>

      <div className="mt-5 border-b border-line">
        <TabNav
          items={[
            { href: "/admin", label: "概览" },
            { href: "/admin/takedowns", label: "举报与下架" },
            { href: "/admin/users", label: "用户" },
            { href: "/admin/audit", label: "操作审计" },
          ]}
        />
      </div>

      <div className="mt-6">{children}</div>
    </div>
  );
}
