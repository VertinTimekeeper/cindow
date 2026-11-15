import Link from "next/link";
import { formatCount, formatDuration, thumbUrl, timeAgo } from "@/lib/format";
import { Avatar } from "./ui/Avatar";
import { MediaImage } from "./ui/MediaImage";

/** 首页 feed 与个人库返回的卡片字段是同一套，取交集做结构类型 */
export type CardVideo = {
  id: string;
  title: string;
  coverUrl: string | null;
  durationSec: number;
  viewCount: number;
  publishedAt: Date | string | null;
  author: { username: string; displayName: string; avatarUrl?: string | null };
  category?: { name: string; slug: string } | null;
};

/**
 * 视频卡片：16:9 封面 + 播放量/时长角标 + 2 行标题 + UP 主首字头像。
 * 悬停只抬升 3px、不缩放、不发光。
 */
export function VideoCard({
  video,
  priority = false,
  manage,
  selected,
  onToggle,
}: {
  video: CardVideo;
  /** 首屏前 4 张封面传 true，其余保持 lazy */
  priority?: boolean;
  manage?: boolean;
  selected?: boolean;
  onToggle?: (id: string) => void;
}) {
  const cover = thumbUrl(video.coverUrl) ?? video.coverUrl;

  return (
    <article className="card-hover group relative transition duration-[180ms] ease-[cubic-bezier(.2,.7,.3,1)] hover:-translate-y-[3px]">
      <Link href={`/watch/${video.id}`} className="block">
        <div className="relative overflow-hidden rounded-[var(--radius-card)] border border-line bg-sunken group-hover:shadow-md">
          {/* 16:9 外框由 MediaImage 的 aspect-ratio 占位，图片绝对定位，不参与布局 */}
          <MediaImage
            src={cover}
            alt={`视频封面：${video.title}`}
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
          {video.title}
        </p>
      </Link>

      <div className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
        <Avatar name={video.author.displayName} src={video.author.avatarUrl} size={17} />
        <Link href={`/u/${video.author.username}`} className="truncate hover:text-accent">
          {video.author.displayName}
        </Link>
        {video.publishedAt && (
          <>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 text-2xs">{timeAgo(video.publishedAt)}</span>
          </>
        )}
      </div>

      {manage && (
        <label className="absolute right-1.5 top-1.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-surface/95 shadow-sm">
          <input
            type="checkbox"
            checked={Boolean(selected)}
            onChange={() => onToggle?.(video.id)}
            aria-label={`选择《${video.title}》`}
            className="h-3.5 w-3.5 accent-[var(--color-accent)]"
          />
        </label>
      )}
    </article>
  );
}
