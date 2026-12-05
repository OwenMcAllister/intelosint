import { Skeleton } from "@/app/components/ui/skeleton";

export function DirectoryLoading() {
  return (
    <div role="status" aria-label="Loading records" className="space-y-6">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-9 w-full max-w-md" />
      <div className="divide-y rounded-lg border">
        {[1, 2, 3, 4].map((row) => (
          <div
            key={row}
            className="flex items-center justify-between gap-6 p-4"
          >
            <Skeleton className="h-5 w-2/5" />
            <Skeleton className="h-4 w-1/4" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function RecordLoading() {
  return (
    <div role="status" aria-label="Loading record" className="space-y-6">
      <div className="space-y-2 border-b pb-5">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-24" />
      </div>
      {[1, 2].map((section) => (
        <div key={section} className="space-y-3 rounded-lg border p-4">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ))}
    </div>
  );
}
