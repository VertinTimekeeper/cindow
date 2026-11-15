/** 骨架与最终布局同形，不做整页 spinner */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

export const CARD_GRID =
  "grid grid-cols-2 gap-x-[10px] gap-y-[18px] sm:gap-x-4 sm:gap-y-6 lg:grid-cols-3 min-[1360px]:grid-cols-4";

/** 单个卡片骨架：与 VideoCard 同形（16:9 封面 + 2 行标题 + 1 行元信息） */
export function VideoCardSkeleton() {
  return (
    <div>
      <Skeleton className="aspect-video w-full rounded-[var(--radius-card)]" />
      <Skeleton className="mt-2.5 h-3.5 w-4/5" />
      <Skeleton className="mt-1.5 h-3 w-1/2" />
    </div>
  );
}

/** 单个横排骨架：与 VideoRow 同形（124×70 缩略图 + 右侧两行） */
export function VideoRowSkeleton() {
  return (
    <div className="flex items-center gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3">
      <Skeleton className="aspect-video w-[124px] shrink-0" />
      <div className="min-w-0 flex-1">
        <Skeleton className="h-4 w-3/5" />
        <Skeleton className="mt-2 h-3 w-2/5" />
      </div>
    </div>
  );
}

export function VideoGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className={CARD_GRID} aria-busy="true" aria-label="正在加载视频">
      {Array.from({ length: count }).map((_, i) => (
        <VideoCardSkeleton key={i} />
      ))}
    </div>
  );
}

export function RowListSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="正在加载列表">
      {Array.from({ length: count }).map((_, i) => (
        <VideoRowSkeleton key={i} />
      ))}
    </div>
  );
}

export function PageSkeleton({ title = true }: { title?: boolean }) {
  return (
    <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6">
      {title && (
        <>
          <Skeleton className="h-6 w-32" />
          <Skeleton className="mt-2 h-3 w-64" />
        </>
      )}
      <div className="mt-6">
        <VideoGridSkeleton />
      </div>
    </div>
  );
}
