import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getStudioVideoAnalytics, studioStatusView } from "@/lib/studio";
import { formatCount, formatDuration, timeAgo } from "@/lib/format";
import { StatusPill } from "@/components/ui/StatusPill";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { TranscodeProgress } from "./transcode-progress";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "稿件数据" };

/** 互动率统一保留一位小数；分母为 0 时显示「—」，不写成 0% */
function formatRate(rate: number | null): string {
  if (rate === null) return "—";
  return `${(rate * 100).toFixed(1)}%`;
}

/** 趋势柱的四个分段，顺序与图例一致 */
const TREND_SERIES = [
  { key: "likes", label: "点赞", className: "bg-accent" },
  { key: "coins", label: "投币", className: "bg-gold" },
  { key: "favorites", label: "收藏", className: "bg-pink" },
  { key: "comments", label: "评论", className: "bg-ink-soft" },
] as const;

export default async function StudioVideoAnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ range?: string | string[] }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/studio");
  const { id } = await params;

  const query = await searchParams;
  const rangeDays: 7 | 30 = query.range === "30" ? 30 : 7;

  const analytics = await getStudioVideoAnalytics(user.id, id, rangeDays);
  if (!analytics) notFound();

  const { video, trend, interactionRate } = analytics;
  const status = studioStatusView(video);
  const maxTotal = Math.max(1, ...trend.map((day) => day.total));
  const interactions = video.likeCount + video.coinCount + video.favoriteCount + video.commentCount;
  const rangeTotals = trend.reduce(
    (sum, day) => ({
      likes: sum.likes + day.likes,
      coins: sum.coins + day.coins,
      favorites: sum.favorites + day.favorites,
      comments: sum.comments + day.comments,
    }),
    { likes: 0, coins: 0, favorites: 0, comments: 0 },
  );
  const hasTranscode = Boolean(video.job) || video.status !== "published";

  return (
    <div className="mx-auto max-w-[1000px] px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold text-ink">稿件数据</h1>
            <StatusPill tone={status.tone}>{status.text}</StatusPill>
            {video.visibility === "unlisted" && <StatusPill tone="neutral">不公开列表</StatusPill>}
            {video.visibility === "private" && <StatusPill tone="neutral">仅自己可见</StatusPill>}
          </div>
          <span className="title-rule mt-2" aria-hidden="true" />
          <p className="mt-2 line-clamp-2 text-sm text-ink-soft">{video.title}</p>
          <p className="mt-1 text-xs text-muted">
            {video.publishedAt ? `发布于 ${timeAgo(video.publishedAt)}` : `创建于 ${timeAgo(video.createdAt)}`}
            {video.durationSec > 0 ? ` · 时长 ${formatDuration(video.durationSec)}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link href="/studio" className="text-xs text-muted hover:text-accent">
            返回创作中心
          </Link>
          <Link href={`/studio/${video.id}/edit`} className="text-xs text-muted hover:text-accent">
            编辑稿件
          </Link>
          {video.status === "published" && !video.isHidden && (
            <Link href={`/watch/${video.id}`} className="text-xs text-accent hover:underline">
              去播放页
            </Link>
          )}
        </div>
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-[var(--radius-card)] border border-line bg-surface px-3 py-2.5">
          <dt className="text-[11px] text-muted">累计播放</dt>
          <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{formatCount(video.viewCount)}</dd>
          <p className="mt-0.5 text-[10px] text-faint">全时段累计，不是趋势</p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-line bg-surface px-3 py-2.5">
          <dt className="text-[11px] text-muted">互动率</dt>
          <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{formatRate(interactionRate)}</dd>
          <p className="mt-0.5 text-[10px] text-faint">（点赞+投币+收藏+评论）/ 播放</p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-line bg-surface px-3 py-2.5">
          <dt className="text-[11px] text-muted">平均观看时长</dt>
          <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">—</dd>
          <p className="mt-0.5 text-[10px] text-faint">缺播放会话表，见下方说明</p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-line bg-surface px-3 py-2.5">
          <dt className="text-[11px] text-muted">累计互动</dt>
          <dd className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{formatCount(interactions)}</dd>
          <p className="mt-0.5 text-[10px] text-faint">
            赞 {formatCount(video.likeCount)} · 币 {formatCount(video.coinCount)} · 藏{" "}
            {formatCount(video.favoriteCount)} · 评 {formatCount(video.commentCount)}
          </p>
        </div>
      </dl>

      {hasTranscode && (
        <section id="transcode" className="mt-6 scroll-mt-24">
          <TranscodeProgress
            videoId={video.id}
            canRetry={video.status !== "rejected"}
            initial={
              video.job
                ? {
                    status: video.job.status,
                    progress: video.job.progress,
                    attempts: video.job.attempts,
                    lastError: video.job.lastError,
                  }
                : null
            }
          />
        </section>
      )}

      <section className="mt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">播放趋势</h2>
          <div className="flex items-center gap-1 rounded-md border border-line bg-surface p-0.5 text-xs">
            {[7, 30].map((days) => (
              <Link
                key={days}
                href={`/studio/${video.id}/analytics?range=${days}`}
                aria-current={rangeDays === days ? "true" : undefined}
                className={
                  rangeDays === days
                    ? "rounded bg-accent-soft px-2.5 py-1 font-medium text-accent"
                    : "rounded px-2.5 py-1 text-muted hover:text-accent"
                }
              >
                近 {days} 天
              </Link>
            ))}
          </div>
        </div>

        <div className="mt-3">
          <InlineNotice title="播放趋势暂不可用（不编造数据）">
            当前 schema 没有按天保存的播放数据：<code className="font-mono">Video.viewCount</code>{" "}
            只是全时段累计值，没有历史快照，无法还原近 7 / 30 天每天的播放量。
            需要新增按天聚合表（例如 <code className="font-mono">VideoDailyStat</code>：
            videoId、day、viewCount、watchSeconds）后才能画播放趋势。
            本轮的 7 / 30 天切换只作用于下方「互动趋势」，那部分数据是真实的。
          </InlineNotice>
        </div>
      </section>

      <section className="mt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">互动趋势（近 {rangeDays} 天）</h2>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
            {TREND_SERIES.map((series) => (
              <span key={series.key} className="inline-flex items-center gap-1">
                <span className={`h-2 w-2 rounded-sm ${series.className}`} aria-hidden="true" />
                {series.label}
              </span>
            ))}
          </div>
        </div>

        <div className="mt-3 rounded-[var(--radius-card)] border border-line bg-surface p-4">
          {trend.every((day) => day.total === 0) ? (
            <p className="py-10 text-center text-xs text-muted">这段时间没有新增点赞、投币、收藏或评论。</p>
          ) : (
            <>
              <div className="flex h-28 items-end gap-[3px]" role="img" aria-label={`近 ${rangeDays} 天互动趋势`}>
                {trend.map((day) => {
                  const height = Math.round((day.total / maxTotal) * 100);
                  return (
                    <div
                      key={day.day}
                      className="group flex h-full flex-1 flex-col-reverse"
                      title={`${day.day}：点赞 ${day.likes} · 投币 ${day.coins} · 收藏 ${day.favorites} · 评论 ${day.comments}`}
                    >
                      <div
                        className="flex flex-col-reverse overflow-hidden rounded-sm"
                        style={{ height: `${height}%`, minHeight: day.total > 0 ? 2 : 0 }}
                      >
                        {TREND_SERIES.map((series) =>
                          day[series.key] > 0 ? (
                            <span
                              key={series.key}
                              className={series.className}
                              style={{ flexGrow: day[series.key], flexBasis: 0 }}
                            />
                          ) : null,
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="mt-1 flex justify-between text-[10px] tabular-nums text-faint">
                <span>{trend[0]?.day}</span>
                <span>{trend[trend.length - 1]?.day}</span>
              </div>
            </>
          )}

          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3 text-xs sm:grid-cols-4">
            <p className="text-muted">
              点赞 <span className="font-medium tabular-nums text-ink">{rangeTotals.likes}</span>
            </p>
            <p className="text-muted">
              投币 <span className="font-medium tabular-nums text-ink">{rangeTotals.coins}</span>
            </p>
            <p className="text-muted">
              收藏 <span className="font-medium tabular-nums text-ink">{rangeTotals.favorites}</span>
            </p>
            <p className="text-muted">
              评论 <span className="font-medium tabular-nums text-ink">{rangeTotals.comments}</span>
            </p>
          </div>
        </div>
      </section>

      <section className="mt-6 rounded-[var(--radius-card)] border border-line bg-surface-soft p-4">
        <h2 className="text-sm font-semibold">缺失的数据表（需要产品与数据层裁决）</h2>
        <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
          <li>
            <span className="font-medium text-ink-soft">播放趋势</span>：需要按天聚合的播放快照，例如{" "}
            <code className="font-mono">VideoDailyStat</code>（videoId、day、viewCount、watchSeconds），
            由播放计数写入路径每日累加；当前只有累计列，无法反推历史。
          </li>
          <li>
            <span className="font-medium text-ink-soft">平均观看时长</span>：需要播放会话明细，例如{" "}
            <code className="font-mono">VideoViewSession</code>（videoId、viewerId、watchedSeconds、createdAt）。
            现有 <code className="font-mono">WatchHistory</code> 只存续播点 progressSec 与最后更新时间，
            是「看到哪儿」而不是「累计看了多久」，拿它算平均值会误导作者，因此这里显示「—」。
          </li>
          <li>
            这两张表都不在本轮改动范围内：约束明确要求不新增迁移，缺字段只写进报告。
          </li>
        </ul>
      </section>

      <p className="mt-6 text-[11px] text-faint">
        统计口径：播放与互动总量只累计「已发布、未被管理员下架、未被软删」的稿件；软删与未发布稿件不计入。
        unlisted / private 仍计入，因为播放页对它们照常累加播放数。
      </p>
    </div>
  );
}
