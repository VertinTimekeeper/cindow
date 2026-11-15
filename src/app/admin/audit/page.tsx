import type { Metadata } from "next";
import Link from "next/link";
import { AUDIT_LOG_PATH } from "@/lib/audit";
import { EmptyState } from "@/components/ui/EmptyState";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { StatusPill } from "@/components/ui/StatusPill";
import { readAuditEvents } from "../_lib/audit-log";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "操作审计" };

const DATE_TIME = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const ACTION_LABELS: Record<string, string> = {
  "video.hide": "下架视频",
  "video.restore": "恢复视频",
  "video.delete": "软删视频",
  "comment.delete": "删除评论",
  "mfa.reset": "重置两步验证",
  "user.create": "建号",
  "account.delete": "注销账号",
  "report.handled": "处理举报",
  "report.dismissed": "忽略举报",
};

type PageProps = {
  searchParams: Promise<{ q?: string | string[]; action?: string | string[] }>;
};

function firstValue(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 操作审计检索（M4 的「检索界面」这一半）。
 *
 * 现状：治理动作只有追加式 JSONL（storage/audit/admin-actions.jsonl），
 * 没有 AuditLog 表、没有轮转。这里只读文件尾部最近的记录，按操作者 / 对象 / 原因 / 动作过滤。
 * 等 AuditLog 表落地后，页面只需换数据源，筛选条件与展示列保持。
 */
export default async function AdminAuditPage({ searchParams }: PageProps) {
  const raw = await searchParams;
  const q = firstValue(raw.q).slice(0, 80);
  const action = firstValue(raw.action);

  const events = await readAuditEvents(1000);
  const qLower = q.toLowerCase();

  const actions = [...new Set(events.map((event) => event.action))].sort();

  const filtered = events.filter((event) => {
    if (action && event.action !== action) return false;
    if (!q) return true;
    return [event.actorLabel, event.targetUsername, event.targetId, event.reason, event.action]
      .join(" ")
      .toLowerCase()
      .includes(qLower);
  });

  const visible = filtered.slice(0, 100);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-ink">操作审计</h2>
          <p className="mt-1 text-xs text-muted">
            按操作者、对象、原因检索治理动作；只读，不支持在此修改或删除记录。
          </p>
        </div>
        <span className="text-[11px] text-faint">
          匹配 {filtered.length} 条 · 显示最近 {visible.length} 条
        </span>
      </div>

      <form action="/admin/audit" method="get" className="mt-4 flex flex-wrap items-center gap-2">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="操作者 / 对象 / 原因 / 动作"
          className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-sm outline-none transition focus:border-accent sm:max-w-[320px]"
        />
        <select
          name="action"
          defaultValue={action}
          className="h-10 rounded-lg border border-line bg-surface px-2.5 text-sm outline-none transition focus:border-accent"
        >
          <option value="">全部动作</option>
          {actions.map((item) => (
            <option key={item} value={item}>
              {ACTION_LABELS[item] ? `${ACTION_LABELS[item]}（${item}）` : item}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="h-10 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink-soft transition hover:border-accent hover:text-accent"
        >
          筛选
        </button>
        {(q || action) && (
          <Link href="/admin/audit" className="text-xs text-muted hover:text-accent">
            清除
          </Link>
        )}
      </form>

      {visible.length === 0 ? (
        <div className="mt-4">
          <EmptyState
            title="没有匹配的审计记录"
            hint="审计文件还不存在或没有符合条件的记录；下架、恢复、重置两步验证等操作会实时追加。"
          />
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
          {visible.map((event, index) => (
            <li key={`${event.ts}-${index}`} className="p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusPill tone={event.source === "cli" ? "warn" : "neutral"}>
                    {event.source === "cli" ? "服务器脚本" : "站内接口"}
                  </StatusPill>
                  <span className="font-mono text-xs text-accent-strong">{event.action}</span>
                  {ACTION_LABELS[event.action] && (
                    <span className="text-xs text-muted">{ACTION_LABELS[event.action]}</span>
                  )}
                  {event.changed ? (
                    <StatusPill tone="success">已生效</StatusPill>
                  ) : (
                    <StatusPill tone="neutral">无变化</StatusPill>
                  )}
                </div>
                <span className="text-[11px] text-muted">{DATE_TIME.format(new Date(event.ts))}</span>
              </div>

              <p className="mt-1.5 text-xs text-ink-soft">
                操作者 <span className="text-ink">{event.actorLabel}</span> → 对象{" "}
                <span className="text-ink">@{event.targetUsername}</span>
              </p>
              <p className="mt-1 text-xs text-ink-soft">原因：{event.reason || "未填写"}</p>
              <p className="mt-1 break-all font-mono text-[11px] text-faint">
                target {event.targetId}
                {event.sessionsRevoked > 0 ? ` · 撤销会话 ${event.sessionsRevoked}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4">
        <InlineNotice title="数据来源与限制">
          审计写在 <code className="font-mono">{AUDIT_LOG_PATH}</code>
          ，是追加式 JSONL：没有 AuditLog 表、没有轮转、没有按时间归档，本页只读文件尾部最近的
          1000 条。要做「按时间范围导出 / 长期检索 / 防篡改」，需要新增表与轮转任务（M4 的另一半，涉及
          prisma 迁移，不在本次范围内）。
        </InlineNotice>
      </div>
    </div>
  );
}
