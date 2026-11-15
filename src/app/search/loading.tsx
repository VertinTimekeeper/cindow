import { Skeleton, VideoGridSkeleton } from "@/components/ui/Skeleton";

export default function SearchLoading() {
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
          {/* 搜索结果首屏同为 getFeed limit=12 */}
          <div className="mt-6">
            <VideoGridSkeleton count={12} />
          </div>
        </div>
      </div>
    </div>
  );
}
