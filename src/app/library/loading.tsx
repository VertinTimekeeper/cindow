import { Skeleton, VideoGridSkeleton } from "@/components/ui/Skeleton";

export default function LibraryLoading() {
  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
      <Skeleton className="h-7 w-28" />
      <Skeleton className="mt-2 h-3 w-64" />
      <div className="mt-5 flex gap-3 border-b border-line pb-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-4 w-16" />
        ))}
      </div>
      {/* 默认落在「收藏」，与 FavoritesGrid 的 LIMIT=24 对齐 */}
      <div className="mt-5">
        <VideoGridSkeleton count={24} />
      </div>
    </div>
  );
}
