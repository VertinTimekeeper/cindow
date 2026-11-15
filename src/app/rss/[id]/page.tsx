import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getRssItem } from "@/lib/rss/queries";
import { bilibiliPlayerUrl, extractBvid } from "@/lib/rss/bilibili";
import { formatDuration } from "@/lib/format";
import { Icon } from "@/components/icons/Icon";
import { MediaImage } from "@/components/ui/MediaImage";

export const dynamic = "force-dynamic";

function fullTime(date: Date | null): string {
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

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const item = await getRssItem(id);
  return { title: item?.title ?? "条目不存在" };
}

export default async function RssItemPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await getCurrentUser();
  const { id } = await params;
  if (!viewer) redirect(`/login?next=${encodeURIComponent(`/rss/${id}`)}`);

  const item = await getRssItem(id);
  if (!item) notFound();

  const internal = item.source.kind === "internal";
  // 只有「B 站来源 + 链接里带 bvid」才内嵌；站内源走 /watch，非 B 站源不硬塞 iframe
  const bvid = internal ? null : extractBvid(item.link);

  return (
    <div className="mx-auto max-w-[880px] px-4 py-6 sm:px-6">
      <Link
        href="/rss"
        className="inline-flex min-h-9 items-center gap-1.5 text-sm text-muted transition hover:text-accent"
      >
        <Icon name="arrow-left" size={16} />
        返回 RSS 订阅
      </Link>

      <article className="mt-3 overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface shadow-sm">
        {bvid ? (
          // B 站官方播放器：16:9 容器包 iframe，播放器自己是跨域文档，不受本站 CSP 的 img/script 影响
          <div className="relative aspect-video w-full bg-black">
            <iframe
              src={bilibiliPlayerUrl(bvid)}
              title={`${item.title} · B 站官方播放器`}
              className="absolute inset-0 h-full w-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="no-referrer-when-downgrade"
              loading="lazy"
            />
          </div>
        ) : (
          item.coverUrl && (
            <div className="relative w-full">
              {/* 详情页只有这一张主封面，直接给 priority；列表页才只让前 4 张优先 */}
              <MediaImage
                src={item.coverUrl}
                alt=""
                ratio="video"
                priority
                className="w-full"
                fallbackLabel="封面暂缺"
              />
              {item.durationSec > 0 && (
                <span className="absolute bottom-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-xs tabular-nums text-[color:var(--on-gradient)]">
                  {formatDuration(item.durationSec)}
                </span>
              )}
            </div>
          )
        )}

        <div className="p-4 sm:p-6">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted">
            <span className="rounded-[4px] bg-accent-soft px-1.5 py-0.5 text-accent-strong">
              {item.source.title}
            </span>
            {item.author && <span>{item.author}</span>}
            <span aria-hidden="true">·</span>
            <time dateTime={item.publishedAt?.toISOString()}>{fullTime(item.publishedAt)}</time>
          </div>

          <h1 className="mt-2 font-serif text-xl font-semibold leading-snug text-ink sm:text-2xl">
            {item.title}
          </h1>

          <p className="mt-4 whitespace-pre-line text-sm leading-7 text-ink-soft">
            {item.summary ?? "该条目没有提供摘要。"}
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line pt-4">
            {internal ? (
              <Link
                href={item.link}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-medium text-surface transition hover:bg-accent-strong"
              >
                去站内播放
                <Icon name="chevron-right" size={16} />
              </Link>
            ) : (
              <a
                href={item.link}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className={
                  bvid
                    ? "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-4 text-sm font-medium text-ink-soft transition hover:border-accent hover:text-accent"
                    : "inline-flex min-h-10 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-medium text-surface transition hover:bg-accent-strong"
                }
              >
                跳回原站
                <Icon name="link" size={16} />
              </a>
            )}
            <span className="text-2xs text-muted">
              本站只保存标题、封面与摘要，完整内容请回原站查看
            </span>
          </div>

          {!internal && !bvid && (
            <p className="mt-3 rounded-[var(--radius-sm)] bg-warn-soft px-3 py-2 text-2xs leading-5 text-warn">
              这条没有可用的 bvid（非 B 站来源，或源数据里缺该字段），无法在站内嵌入播放，请用上面的「跳回原站」观看。
            </p>
          )}
        </div>
      </article>
    </div>
  );
}
