import { Skeleton, VideoGridSkeleton } from "@/components/ui/Skeleton";

export default function FeedLoading() {
  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6" aria-busy="true" aria-label="正在加载">
      <div className="flex gap-8">
        <div className="hidden w-[176px] shrink-0 space-y-2 lg:block">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="mt-2 h-3 w-56" />
          {/* 与 getFeed 首屏 limit=12 一致：加载完成后不会从 8 张占位跳到 12 张 */}
          <div className="mt-6">
            <VideoGridSkeleton count={12} />
          </div>
        </div>
      </div>
    </div>
  );
}
