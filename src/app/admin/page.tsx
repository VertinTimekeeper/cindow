import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { readAuditEvents } from "./_lib/audit-log";
import { EmptyState } from "@/components/ui/EmptyState";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { StatusPill } from "@/components/ui/StatusPill";
import { formatCount, timeAgo } from "@/lib/format";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "概览" };

const DATE_TIME = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** 与 transcode worker 的判死口径一致：processing 超过 10 分钟没有心跳即视为卡死 */
const STUCK_MS = 10 * 60 * 1000;

/**
 * 后台概览：只读聚合视图。
 *
 * 这里不提供任何写操作，目的是让管理员一眼看到
 * 「有多少待处理举报 / 下架 / 转码异常 / 最近谁做了什么治理动作」，
 * 具体处置仍走「举报与下架」页（每次都校验 ADMIN 并写审计）。
 */
export default async function AdminOverviewPage() {
  const stuckBefore = new Date(Date.now() - STUCK_MS);

  const [
    users,
    admins,
    deletedUsers,
    publishedVideos,
    hiddenVideos,
    deletedVideos,
    pendingReports,
    failedJobs,
    stuckJobs,
    auditEvents,
    recentDeleted,
  ] = await Promise.all([
    prisma.user.count({ where: { isDeleted: false } }),
    prisma.user.count({ where: { isDeleted: false, role: "ADMIN" } }),
    prisma.user.count({ where: { isDeleted: true } }),
    prisma.video.count({ where: { status: "published", isHidden: false, isDeleted: false } }),
    prisma.video.count({ where: { isHidden: true, isDeleted: false } }),
    prisma.video.count({ where: { isDeleted: true } }),
    prisma.report.count({ where: { status: "pending" } }),
    prisma.transcodeJob.count({ where: { status: "failed" } }),
    prisma.transcodeJob.count({
      where: {
        status: "processing",
        OR: [{ heartbeatAt: null }, { heartbeatAt: { lt: stuckBefore } }],
      },
    }),
    readAuditEvents(8),
    prisma.video.findMany({
      where: { isDeleted: true },
      orderBy: [{ deletedAt: "desc" }, { id: "desc" }],
      take: 6,
      select: {
        id: true,
        title: true,
        deletedAt: true,
        deletedByRole: true,
        deleteReason: true,
        author: { select: { username: true, displayName: true } },
      },
    }),
  ]);

  const stats = [
    { label: "正常账号", value: users, hint: `其中管理员 ${admins} · 已注销 ${deletedUsers}` },
    { label: "已发布稿件", value: publishedVideos, hint: "公开可见且未下架、未软删" },
    { label: "已下架", value: hiddenVideos, hint: "isHidden，作者创作中心仍可见" },
    { label: "待处理举报", value: pendingReports, hint: "举报入口接入后开始累积" },
  ];

  const anomalies = [
    {
      label: "转码失败任务",
      value: failedJobs,
      tone: failedJobs > 0 ? ("danger" as const) : ("neutral" as const),
      hint: "worker 已放弃或超过重试上限，需在创作中心或运维侧处理",
    },
    {
      label: "转码心跳超时",
      value: stuckJobs,
      tone: stuckJobs > 0 ? ("warn" as const) : ("neutral" as const),
      hint: "processing 超过 10 分钟无心跳，transcode-worker 会自动回收",
    },
    {
      label: "软删待硬删",
      value: deletedVideos,
      tone: deletedVideos > 0 ? ("warn" as const) : ("neutral" as const),
      hint: "isDeleted 行保留 30 天，由 purge-deleted 任务清理",
    },
  ];

  return (
    <div className="space-y-6">
      <section className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {stats.map((item) => (
          <div
            key={item.label}
            className="rounded-[var(--radius-card)] border border-line bg-surface px-3.5 py-3"
          >
            <p className="text-[11px] text-muted">{item.label}</p>
            <p className="mt-0.5 text-xl font-semibold tabular-nums text-ink">
              {formatCount(item.value)}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-faint">{item.hint}</p>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section>
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold">异常与待清理</h2>
            <Link href="/admin/takedowns" className="text-xs text-accent hover:underline">
              去处置
            </Link>
          </div>
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
            {anomalies.map((item) => (
              <li key={item.label} className="flex items-start justify-between gap-3 p-3.5">
                <div className="min-w-0">
                  <p className="text-sm text-ink">{item.label}</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted">{item.hint}</p>
                </div>
                <StatusPill tone={item.tone}>{item.value} 条</StatusPill>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-faint">
            「举报入口」尚未接入（G11），待处理举报为 0 不代表站内没有违规内容。
          </p>
        </section>

        <section>
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold">最近治理动作</h2>
            <Link href="/admin/audit" className="text-xs text-accent hover:underline">
              查看全部
            </Link>
          </div>

          {auditEvents.length === 0 ? (
            <div className="mt-3">
              <EmptyState
                title="还没有治理动作记录"
                hint="下架、恢复、重置两步验证等操作会追加到 storage/audit/admin-actions.jsonl，这里只读展示。"
              />
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
              {auditEvents.map((event, index) => (
                <li key={`${event.ts}-${index}`} className="p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs text-accent-strong">{event.action}</span>
                    <span className="text-[11px] text-muted">
                      {DATE_TIME.format(new Date(event.ts))}（{timeAgo(event.ts)}）
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">
                    {event.actorLabel} → @{event.targetUsername}
                    {event.reason ? ` · ${event.reason}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section>
        <h2 className="text-sm font-semibold">最近软删的稿件</h2>
        <p className="mt-1 text-xs text-muted">
          软删后作者创作中心不再显示；管理员下架请用「举报与下架」页（isHidden，可恢复）。
        </p>

        {recentDeleted.length === 0 ? (
          <div className="mt-3">
            <EmptyState title="没有软删的稿件" hint="作者自助删除与治理删除都会出现在这里。" />
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
            {recentDeleted.map((video) => (
              <li key={video.id} className="flex flex-wrap items-start justify-between gap-2 p-3.5">
                <div className="min-w-0">
                  <p className="line-clamp-1 text-sm text-ink">{video.title}</p>
                  <p className="mt-1 text-xs text-muted">
                    {video.author.displayName} · @{video.author.username} ·{" "}
                    {video.deletedAt ? timeAgo(video.deletedAt) : "未知时间"}
                  </p>
                  <p className="mt-1 break-all font-mono text-[11px] text-faint">{video.id}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusPill tone={video.deletedByRole === "ADMIN" ? "danger" : "neutral"}>
                    {video.deletedByRole === "ADMIN" ? "管理员删除" : "作者删除"}
                  </StatusPill>
                  <span className="text-[11px] text-muted">
                    {video.deleteReason || "未填写原因"}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <InlineNotice title="权限边界">
        本页与全部 /api/admin 路由都在服务端校验 ADMIN；非管理员访问 /admin/* 返回 404，
        接口返回 403。页面不显示入口不等于接口安全，写操作一律走服务端守卫并写审计。
      </InlineNotice>
    </div>
  );
}
