import { Skeleton } from "@/components/ui/Skeleton";

export default function SettingsLoading() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6">
      <Skeleton className="h-7 w-28" />
      <Skeleton className="mt-2 h-3 w-64" />
      <div className="mt-6 grid gap-6 lg:grid-cols-[160px_minmax(0,1fr)]">
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
        <div className="space-y-4">
          <Skeleton className="h-40 w-full rounded-[var(--radius-card)]" />
          <Skeleton className="h-32 w-full rounded-[var(--radius-card)]" />
        </div>
      </div>
    </div>
  );
}
