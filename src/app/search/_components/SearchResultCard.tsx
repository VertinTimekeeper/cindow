import Link from "next/link";
import type { SearchItem } from "@/lib/search";
import { excerptAround } from "@/lib/search-text";
import { formatCount, formatDuration, timeAgo } from "@/lib/format";
import { Avatar } from "@/components/ui/Avatar";
import { MediaImage } from "@/components/ui/MediaImage";
import { HighlightText } from "./HighlightText";

/** 搜索结果卡片：比普通卡片多一行高亮简介，标签也展示出来，方便判断为什么命中 */
export function SearchResultCard({
  video,
  tokens,
  priority = false,
}: {
  video: SearchItem;
  tokens: string[];
  priority?: boolean;
}) {
  const excerpt = excerptAround(video.description, tokens, 140);

  return (
    <article className="card-hover group relative transition duration-[180ms] ease-[cubic-bezier(.2,.7,.3,1)] hover:-translate-y-[3px]">
      <Link href={`/watch/${video.id}`} className="block">
        <div className="relative overflow-hidden rounded-[var(--radius-card)] border border-line bg-sunken group-hover:shadow-md">
          <MediaImage
            src={video.coverUrl}
            alt=""
            ratio="video"
            priority={priority}
            className="w-full"
            fallbackLabel="暂无封面"
          />

          <span className="cat-chip pointer-events-none absolute left-1.5 top-1.5 rounded-[4px] px-1.5 py-0.5 text-[9px] font-medium uppercase leading-none tracking-[0.14em]">
            CINDOW{video.category ? ` / ${video.category.name}` : ""}
          </span>

          <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-2xs tabular-nums text-[color:var(--on-gradient)]">
            {formatCount(video.viewCount)} 播放
          </span>

          <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-2xs tabular-nums text-[color:var(--on-gradient)]">
            {formatDuration(video.durationSec)}
          </span>
        </div>

        <p className="mt-2.5 line-clamp-2 min-h-[42px] font-sans text-card font-medium text-ink transition group-hover:text-accent">
          <HighlightText text={video.title} tokens={tokens} />
        </p>
      </Link>

      {excerpt && (
        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted">
          <HighlightText
            text={excerpt}
            tokens={tokens}
            markClassName="rounded-[2px] bg-accent-soft/70 px-0.5 text-ink"
          />
        </p>
      )}

      <div className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
        <Avatar name={video.author.displayName} src={video.author.avatarUrl} size={17} />
        <Link href={`/u/${video.author.username}`} className="truncate hover:text-accent">
          <HighlightText
            text={video.author.displayName}
            tokens={tokens}
            markClassName="rounded-[2px] bg-accent-soft px-0.5 text-accent-strong"
          />
        </Link>
        {video.publishedAt && (
          <>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 text-2xs">{timeAgo(video.publishedAt)}</span>
          </>
        )}
      </div>

      {video.tags.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {video.tags.slice(0, 3).map((tag) => (
            <span
              key={tag.slug}
              className="inline-flex items-center rounded-full border border-line bg-sunken px-1.5 py-0.5 text-[10px] leading-none text-faint"
            >
              <HighlightText
                text={tag.name}
                tokens={tokens}
                markClassName="rounded-[2px] bg-transparent p-0 text-accent-strong"
              />
            </span>
          ))}
        </div>
      )}
    </article>
  );
}
