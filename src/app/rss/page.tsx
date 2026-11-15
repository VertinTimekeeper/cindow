import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getRssItems, getRssSources } from "@/lib/rss/queries";
import { formatDuration, timeAgo } from "@/lib/format";
import { MediaImage } from "@/components/ui/MediaImage";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "RSS 订阅" };

function hostOf(url: string): string {
  if (url.startsWith("internal://")) return "站内";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function formatTime(date: Date | null): string {
  if (!date) return "时间未知";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export default async function RssPage() {
  // 本分区默认只对登录用户可见，且不进入首页/搜索等既有分区的取数逻辑
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login?next=%2Frss");

  const [sources, items] = await Promise.all([getRssSources(), getRssItems()]);
  const failed = sources.filter((source) => source.lastError);

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold text-ink">RSS 订阅</h1>
        <span className="title-rule mt-2" aria-hidden="true" />
        <p className="mt-2 text-xs text-muted">
          订阅源 {sources.length} 个 · 条目 {items.length} 条 · 只保存标题、封面地址与摘要，正文请回原站阅读
        </p>
      </header>

      <section aria-labelledby="rss-sources" className="mb-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="rss-sources" className="text-sm font-medium text-ink">
            订阅源
          </h2>
          {failed.length > 0 && (
            <span className="rounded-full bg-warn-soft px-2 py-0.5 text-2xs text-warn">
              {failed.length} 个源最近抓取失败
            </span>
          )}
        </div>

        {sources.length === 0 ? (
          <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/60 px-6 py-10 text-center">
            <p className="text-sm text-ink-soft">还没有订阅源</p>
            <p className="mt-1.5 text-xs text-muted">
              运行 <code className="font-mono">npm run rss:seed</code> 接入示例源。
            </p>
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {sources.map((source) => (
              <li
                key={source.id}
                className="rounded-[var(--radius-card)] border border-line bg-surface p-3.5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="line-clamp-1 text-sm font-medium text-ink">{source.title}</p>
                  <span className="shrink-0 rounded-[4px] bg-accent-soft px-1.5 py-0.5 text-2xs text-accent-strong">
                    {source.kind === "internal" ? "站内" : "B站"}
                  </span>
                </div>
                <p className="mt-1 truncate text-2xs text-muted" title={source.siteUrl ?? source.url}>
                  {source.siteUrl ? hostOf(source.siteUrl) : hostOf(source.url)}
                </p>
                <div className="mt-2 flex items-center gap-2 text-2xs text-muted">
                  <span className="tabular-nums">{source.itemCount} 条</span>
                  <span aria-hidden="true">·</span>
                  <span>{source.lastFetchedAt ? `${timeAgo(source.lastFetchedAt)}更新` : "尚未抓取"}</span>
                  {!source.enabled && (
                    <span className="rounded bg-sunken px-1 text-ink-soft">已停用</span>
                  )}
                </div>
                {source.lastError && (
                  <p className="mt-2 line-clamp-2 rounded-[var(--radius-sm)] bg-warn-soft px-2 py-1 text-2xs text-warn">
                    抓取失败：{source.lastError}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="rss-items">
        <div className="mb-3 flex items-end justify-between gap-4">
          <h2 id="rss-items" className="text-sm font-medium text-ink">
            最新条目
          </h2>
          <span className="text-2xs text-muted">按发布时间倒序</span>
        </div>

        {items.length === 0 ? (
          <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/60 px-6 py-16 text-center">
            <p className="text-sm text-ink-soft">还没有抓取到条目</p>
            <p className="mt-1.5 text-xs text-muted">
              运行 <code className="font-mono">npm run rss:fetch</code> 拉取订阅源后刷新本页。
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
            {items.map((item, index) => (
              <li key={item.id} className="transition hover:bg-surface-soft">
                {/* 封面 + 文字是一个 <a>，直达按钮是同级的第二个格子：
                    不做嵌套 <a>，也不用绝对定位压住文字。手机封面缩到 104px，
                    375px 下标题仍有约 130px，不再被右侧按钮挤成一列字 */}
                <div className="flex items-center gap-3 p-3 sm:gap-4">
                  <Link
                    href={`/rss/${item.id}`}
                    className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4"
                  >
                  <div className="relative w-[104px] shrink-0 overflow-hidden rounded-[var(--radius-sm)] border border-line bg-sunken sm:w-[180px]">
                    {/* 外站封面直连 CDN，站内封面是已签名的 /media 地址；两者都不经过 next/image */}
                    <MediaImage
                      src={item.coverUrl}
                      alt=""
                      ratio="video"
                      priority={index < 4}
                      className="w-full"
                      fallbackLabel="无封面"
                    />
                    {item.durationSec > 0 && (
                      <span className="pointer-events-none absolute bottom-1 right-1 rounded-full bg-black/60 px-1.5 py-0.5 text-2xs tabular-nums text-[color:var(--on-gradient)]">
                        {formatDuration(item.durationSec)}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 font-sans text-card font-medium text-ink">
                      {item.title}
                    </p>
                    {item.summary && (
                      // 375px 下摘要会把标题挤没，手机上先省略，保留标题与来源
                      <p className="mt-1 hidden line-clamp-2 text-xs text-muted sm:block">{item.summary}</p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted">
                      <span className="rounded-[4px] border border-line-strong px-1.5 py-0.5 text-ink-soft">
                        {item.source.title}
                      </span>
                      {item.author && <span>{item.author}</span>}
                      {item.publishedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <time dateTime={item.publishedAt.toISOString()} title={formatTime(item.publishedAt)}>
                            {timeAgo(item.publishedAt)}
                          </time>
                        </>
                      )}
                    </div>
                  </div>
                </Link>

                  {/* 直达入口：外站开新窗口，站内源去播放页；与标题同级，不覆盖文字 */}
                  <div className="flex shrink-0 items-center">
                    {item.source.kind === "internal" ? (
                      <Link
                        href={item.link}
                        className="inline-flex min-h-9 items-center rounded-full border border-line-strong bg-surface px-2.5 text-2xs text-ink-soft transition hover:border-accent hover:text-accent"
                      >
                        站内观看
                      </Link>
                    ) : (
                      <a
                        href={item.link}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="inline-flex min-h-9 items-center rounded-full border border-line-strong bg-surface px-2.5 text-2xs text-ink-soft transition hover:border-accent hover:text-accent"
                      >
                        原站
                      </a>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
