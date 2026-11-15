import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { EmptyState } from "@/components/ui/EmptyState";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { StatusPill } from "@/components/ui/StatusPill";
import { timeAgo } from "@/lib/format";
import { latestHideReasons, readAuditEvents } from "../_lib/audit-log";
import { reportReasonLabel, reportTargetLabel, visibilityLabel } from "../_lib/reasons";
import { ManualTakedownForm } from "../_components/ManualTakedownForm";
import { ModerationActions } from "../_components/ModerationActions";
import { ReportDismissButton } from "../_components/ReportDismissButton";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "举报与下架" };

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
  searchParams: Promise<{ tab?: string | string[]; q?: string | string[] }>;
};

type ReportRow = Awaited<ReturnType<typeof loadReports>>[number];

function firstValue(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 举报与下架（F15）。
 *
 * - 两 Tab：待处理举报 / 已下架（isHidden）。软删的 tombstone 单列在已下架页底部，只读。
 * - 同一视频的多条举报合并成一行：原因去重成 chips，显示举报数与最近时间。
 * - 下架/恢复/忽略都在服务端再次校验 ADMIN 并写 JSONL 审计；下架会顺带把该视频的
 *   pending 举报置为 handled。
 * - 举报写入入口（G11）尚未落地，所以队列可能为空；手动下架保证后台现在就能用。
 */
export default async function AdminTakedownsPage({ searchParams }: PageProps) {
  const raw = await searchParams;
  const tab = firstValue(raw.tab) === "hidden" ? "hidden" : "reports";
  const q = firstValue(raw.q).slice(0, 80);
  const qLower = q.toLowerCase();

  const [reports, pendingCount, hiddenCount, hiddenVideos, softDeleted, auditEvents] = await Promise.all([
    loadReports(),
    prisma.report.count({ where: { status: "pending" } }),
    prisma.video.count({ where: { isHidden: true, isDeleted: false } }),
    prisma.video.findMany({
      where: {
        isHidden: true,
        isDeleted: false,
        ...(q
          ? {
              OR: [
                { id: { contains: q } },
                { title: { contains: q, mode: "insensitive" as const } },
              ],
            }
          : {}),
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: 100,
      select: {
        id: true,
        title: true,
        visibility: true,
        updatedAt: true,
        author: { select: { username: true, displayName: true } },
      },
    }),
    prisma.video.findMany({
      where: { isDeleted: true },
      orderBy: [{ deletedAt: "desc" }, { id: "desc" }],
      take: 10,
      select: {
        id: true,
        title: true,
        deletedAt: true,
        deletedByRole: true,
        deleteReason: true,
        author: { select: { username: true, displayName: true } },
      },
    }),
    readAuditEvents(500),
  ]);

  const hideReasons = latestHideReasons(auditEvents);

  // 视频举报按视频合并；评论/用户举报无法用「下架视频」处置，单独列出
  type Group = {
    videoId: string;
    title: string;
    author: string;
    username: string;
    visibility: string;
    isHidden: boolean;
    isDeleted: boolean;
    latest: Date;
    reports: ReportRow[];
  };

  const groups = new Map<string, Group>();
  const otherReports: ReportRow[] = [];

  for (const report of reports) {
    if (report.targetType === "video" && report.video) {
      const existing = groups.get(report.video.id);
      if (existing) {
        existing.reports.push(report);
      } else {
        groups.set(report.video.id, {
          videoId: report.video.id,
          title: report.video.title,
          author: report.video.author.displayName,
          username: report.video.author.username,
          visibility: report.video.visibility,
          isHidden: report.video.isHidden,
          isDeleted: report.video.isDeleted,
          latest: report.createdAt,
          reports: [report],
        });
      }
    } else {
      otherReports.push(report);
    }
  }

  const allGroups = [...groups.values()].sort((a, b) => b.latest.getTime() - a.latest.getTime());
  const visibleGroups = q
    ? allGroups.filter(
        (group) =>
          group.videoId.toLowerCase().includes(qLower) ||
          group.title.toLowerCase().includes(qLower) ||
          group.author.toLowerCase().includes(qLower) ||
          group.reports.some(
            (report) =>
              report.reason.toLowerCase().includes(qLower) ||
              reportReasonLabel(report.reason).toLowerCase().includes(qLower),
          ),
      )
    : allGroups;

  const visibleOther = q
    ? otherReports.filter(
        (report) =>
          report.targetId.toLowerCase().includes(qLower) ||
          reportTargetLabel(report.targetType).includes(q) ||
          report.reason.toLowerCase().includes(qLower) ||
          reportReasonLabel(report.reason).toLowerCase().includes(qLower),
      )
    : otherReports;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-ink">内容治理</h2>
          <p className="mt-1 text-xs text-muted">
            下架 = isHidden：全站列表与搜索不再出现、播放直链 404，作者创作中心仍显示「已被管理员下架」，可恢复。
          </p>
        </div>
      </div>

      <nav aria-label="治理分类" className="-mb-px mt-4 flex gap-1 overflow-x-auto border-b border-line">
        {[
          { key: "reports", label: "待处理举报", count: pendingCount },
          { key: "hidden", label: "已下架", count: hiddenCount },
        ].map((item) => {
          const active = tab === item.key;
          const href =
            item.key === "hidden"
              ? `/admin/takedowns?tab=hidden${q ? `&q=${encodeURIComponent(q)}` : ""}`
              : `/admin/takedowns${q ? `?q=${encodeURIComponent(q)}` : ""}`;
          return (
            <Link
              key={item.key}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex h-[38px] shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm transition ${
                active
                  ? "border-accent font-medium text-accent"
                  : "border-transparent text-ink-soft hover:text-accent"
              }`}
            >
              {item.label}
              <span className="tabular-nums text-2xs text-muted">{item.count}</span>
            </Link>
          );
        })}
      </nav>

      <form action="/admin/takedowns" method="get" className="mt-4 flex flex-wrap items-center gap-2">
        {tab === "hidden" && <input type="hidden" name="tab" value="hidden" />}
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="按标题 / ID / 举报原因筛选"
          className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-sm outline-none transition focus:border-accent sm:max-w-[320px]"
        />
        <button
          type="submit"
          className="h-10 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink-soft transition hover:border-accent hover:text-accent"
        >
          筛选
        </button>
        {q && (
          <Link href={tab === "hidden" ? "/admin/takedowns?tab=hidden" : "/admin/takedowns"} className="text-xs text-muted hover:text-accent">
            清除
          </Link>
        )}
      </form>

      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="min-w-0">
          {tab === "reports" ? (
            <>
              <h3 className="text-sm font-semibold">待处理举报</h3>
              <p className="mt-1 text-xs text-muted">最多显示最近 200 条举报，按视频合并。</p>

              {visibleGroups.length === 0 && visibleOther.length === 0 ? (
                <div className="mt-3">
                  <EmptyState
                    title="没有待处理的举报"
                    hint="站内举报入口尚未接入（G11）；已有举报会出现在这里。没有举报时也可以用右侧「手动下架」按 ID 处置。"
                  />
                </div>
              ) : (
                <>
                  {visibleGroups.length > 0 && (
                    <ul className="mt-3 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
                      {visibleGroups.map((group) => {
                        const reasonCounts = new Map<string, number>();
                        for (const report of group.reports) {
                          reasonCounts.set(report.reason, (reasonCounts.get(report.reason) ?? 0) + 1);
                        }
                        return (
                          <li key={group.videoId} className="p-3.5">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="line-clamp-1 text-sm text-ink">{group.title}</p>
                                <p className="mt-1 text-xs text-muted">
                                  {group.author} · @{group.username} · 举报 {group.reports.length} 次 · 最近{" "}
                                  {timeAgo(group.latest)}
                                </p>

                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  <StatusPill tone="neutral">{visibilityLabel(group.visibility)}</StatusPill>
                                  {[...reasonCounts.entries()].map(([reason, count]) => (
                                    <span
                                      key={reason}
                                      className="rounded-full border border-line px-2 py-0.5 text-[11px] text-ink-soft"
                                    >
                                      {reportReasonLabel(reason)}
                                      {count > 1 ? ` ×${count}` : ""}
                                    </span>
                                  ))}
                                </div>
                              </div>

                              <div className="flex shrink-0 items-start gap-2">
                                {group.isDeleted ? (
                                  <StatusPill tone="warn">已软删</StatusPill>
                                ) : group.isHidden ? (
                                  <StatusPill tone="danger" icon="shield">
                                    已下架
                                  </StatusPill>
                                ) : (
                                  <ModerationActions videoId={group.videoId} action="hide" />
                                )}
                              </div>
                            </div>

                            <details className="mt-2">
                              <summary className="cursor-pointer text-[11px] text-muted hover:text-accent">
                                举报明细
                              </summary>
                              <ul className="mt-1.5 space-y-1">
                                {group.reports.map((report) => (
                                  <li
                                    key={report.id}
                                    className="flex flex-wrap items-center justify-between gap-2 text-[11px] leading-relaxed text-ink-soft"
                                  >
                                    <span>
                                      <span className="text-muted">@{report.reporter.username}</span> ·{" "}
                                      {reportReasonLabel(report.reason)} ·{" "}
                                      {DATE_TIME.format(report.createdAt)}
                                      {report.detail ? ` · ${report.detail}` : ""}
                                    </span>
                                    {(group.isHidden || group.isDeleted) && (
                                      <ReportDismissButton reportId={report.id} status="handled" />
                                    )}
                                  </li>
                                ))}
                              </ul>
                            </details>

                            <p className="mt-1.5 break-all font-mono text-[11px] text-faint">{group.videoId}</p>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {visibleOther.length > 0 && (
                    <div className="mt-5">
                      <h4 className="text-sm font-semibold">其他对象的举报</h4>
                      <p className="mt-1 text-xs text-muted">
                        评论与用户举报不能靠「下架视频」处理：评论请到播放页或调用管理员删评论接口，用户请线下核实。
                      </p>
                      <ul className="mt-2 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
                        {visibleOther.map((report) => (
                          <li key={report.id} className="flex flex-wrap items-start justify-between gap-3 p-3.5">
                            <div className="min-w-0">
                              <p className="text-sm text-ink">
                                {reportTargetLabel(report.targetType)} ·{" "}
                                <span className="font-mono text-xs text-ink-soft">{report.targetId}</span>
                              </p>
                              <p className="mt-1 text-xs text-muted">
                                {reportReasonLabel(report.reason)} · @{report.reporter.username} ·{" "}
                                {DATE_TIME.format(report.createdAt)}
                              </p>
                              {report.detail && (
                                <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">{report.detail}</p>
                              )}
                            </div>
                            <ReportDismissButton reportId={report.id} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              <h3 className="text-sm font-semibold">已下架视频</h3>
              <p className="mt-1 text-xs text-muted">isHidden=true，按最近一次状态更新倒序，最多 100 条。</p>

              {hiddenVideos.length === 0 ? (
                <div className="mt-3">
                  <EmptyState
                    title={q ? "没有匹配的已下架视频" : "没有被下架的视频"}
                    hint="下架后的视频会出现在这里，可一键恢复；作者自设「不公开列表」不会出现在这里。"
                  />
                </div>
              ) : (
                <ul className="mt-3 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
                  {hiddenVideos.map((video) => {
                    const hideEvent = hideReasons.get(video.id);
                    return (
                      <li key={video.id} className="p-3.5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="line-clamp-1 text-sm text-ink">{video.title}</p>
                            <p className="mt-1 text-xs text-muted">
                              {video.author.displayName} · @{video.author.username} ·{" "}
                              {timeAgo(video.updatedAt)}
                            </p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <StatusPill tone="danger" icon="shield">
                                已下架
                              </StatusPill>
                              <StatusPill tone="neutral">{visibilityLabel(video.visibility)}</StatusPill>
                            </div>
                            <p className="mt-1.5 text-[11px] text-ink-soft">
                              下架原因：
                              {hideEvent ? (
                                <>
                                  {hideEvent.reason}
                                  <span className="text-muted">（{DATE_TIME.format(new Date(hideEvent.ts))}）</span>
                                </>
                              ) : (
                                <span className="text-muted">审计里没有记录（可能早于审计落盘）</span>
                              )}
                            </p>
                            <p className="mt-1 break-all font-mono text-[11px] text-faint">{video.id}</p>
                          </div>
                          <ModerationActions videoId={video.id} action="restore" />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="mt-6">
                <h4 className="text-sm font-semibold">最近软删（不可在站内恢复）</h4>
                <p className="mt-1 text-xs text-muted">
                  作者自助删除或治理软删的 tombstone，最多 10 条；30 天后由运维任务硬删。
                </p>
                {softDeleted.length === 0 ? (
                  <p className="mt-2 text-xs text-muted">没有软删的稿件。</p>
                ) : (
                  <ul className="mt-2 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
                    {softDeleted.map((video) => (
                      <li key={video.id} className="flex flex-wrap items-start justify-between gap-2 p-3">
                        <div className="min-w-0">
                          <p className="line-clamp-1 text-sm text-ink-soft">{video.title}</p>
                          <p className="mt-0.5 text-[11px] text-muted">
                            {video.author.displayName} · @{video.author.username} ·{" "}
                            {video.deletedAt ? DATE_TIME.format(video.deletedAt) : "未知时间"}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusPill tone={video.deletedByRole === "ADMIN" ? "danger" : "neutral"}>
                            {video.deletedByRole === "ADMIN" ? "管理员删除" : "作者删除"}
                          </StatusPill>
                          {video.deleteReason && (
                            <span className="text-[11px] text-muted">{video.deleteReason}</span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </section>

        <aside className="space-y-4">
          <ManualTakedownForm />
          <InlineNotice title="口径对照">
            <ul className="mt-1 list-disc space-y-1 pl-4">
              <li>管理员下架：isHidden，直链 404，只有管理员能恢复。</li>
              <li>作者「不公开列表」：visibility=unlisted，知道链接仍可播放。</li>
              <li>软删：isDeleted，作者创作中心不再显示，30 天后硬删。</li>
              <li>所有下架/恢复/忽略都会写入审计，可在「操作审计」检索。</li>
            </ul>
          </InlineNotice>
        </aside>
      </div>
    </div>
  );
}

function loadReports() {
  return prisma.report.findMany({
    where: { status: "pending" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
    select: {
      id: true,
      targetType: true,
      targetId: true,
      reason: true,
      detail: true,
      createdAt: true,
      videoId: true,
      video: {
        select: {
          id: true,
          title: true,
          visibility: true,
          isHidden: true,
          isDeleted: true,
          author: { select: { username: true, displayName: true } },
        },
      },
      reporter: { select: { username: true } },
    },
  });
}
