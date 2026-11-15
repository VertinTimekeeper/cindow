import Link from "next/link";
import type { ReactNode } from "react";
import { formatCount, formatDuration, thumbUrl, timeAgo } from "@/lib/format";
import type { CardVideo } from "./VideoCard";
import { MediaImage } from "./ui/MediaImage";

/**
 * 横向列表单元：缩略图 124×70（compact 96×54）+ 2 行标题 + 元信息。
 * 进度条与右侧操作位是可选的，稍后再看 / 历史 / 播放页右栏共用。
 */
export function VideoRow({
  video,
  priority = false,
  compact = false,
  progressSec,
  lead,
  action,
  meta,
}: {
  video: CardVideo;
  /** 首屏前 4 张封面传 true，其余保持 lazy */
  priority?: boolean;
  compact?: boolean;
  progressSec?: number;
  lead?: ReactNode;
  action?: ReactNode;
  meta?: string;
}) {
  const cover = thumbUrl(video.coverUrl) ?? video.coverUrl;
  const pct =
    typeof progressSec === "number" && video.durationSec > 0
      ? Math.min(100, Math.round((progressSec / video.durationSec) * 100))
      : null;

  return (
    <div className="flex items-start gap-3">
      {lead}

      <Link
        href={`/watch/${video.id}`}
        tabIndex={-1}
        aria-hidden="true"
        className={`relative shrink-0 overflow-hidden rounded-md border border-line bg-sunken ${
          // 375px 下右侧还有「继续观看 / 移除」操作列，缩略图收窄 20px 把宽度让给标题
          compact ? "w-20 sm:w-24" : "w-[104px] sm:w-[124px]"
        }`}
      >
        {/* 缩略图固定 16:9，占位框先撑开高度，慢网下不会挤压右侧标题 */}
        <MediaImage
          src={cover}
          alt={`视频封面：${video.title}`}
          ratio="video"
          priority={priority}
          className="w-full"
          fallbackLabel="暂无封面"
        />
        <span className="absolute bottom-1 right-1 rounded bg-black/65 px-1 py-px text-[10px] tabular-nums text-[color:var(--on-gradient)]">
          {formatDuration(video.durationSec)}
        </span>
        {pct !== null && (
          <span className="absolute inset-x-0 bottom-0 h-[3px] bg-black/30" aria-hidden="true">
            <span className="progress-fill block h-full" style={{ width: `${pct}%` }} />
          </span>
        )}
      </Link>

      <div className="min-w-0 flex-1">
        <Link
          href={`/watch/${video.id}`}
          className="line-clamp-2 font-sans text-card font-medium text-ink transition hover:text-accent"
        >
          {video.title}
          <span className="sr-only">，时长 {formatDuration(video.durationSec)}</span>
        </Link>
        <p className="mt-1 text-2xs text-muted">
          <Link href={`/u/${video.author.username}`} className="hover:text-accent">
            {video.author.displayName}
          </Link>
          <span aria-hidden="true"> · </span>
          <span className="tabular-nums">{formatCount(video.viewCount)} 播放</span>
          {video.publishedAt && (
            <>
              <span aria-hidden="true"> · </span>
              <span>{timeAgo(video.publishedAt)}</span>
            </>
          )}
        </p>
        {meta && <p className="mt-1 text-2xs text-muted">{meta}</p>}
      </div>

      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
