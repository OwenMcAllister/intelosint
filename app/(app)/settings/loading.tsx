import { Skeleton } from "@/app/components/ui/skeleton";
export default function Loading() {
  return (
    <div role="status" aria-label="Loading settings" className="space-y-5">
      <Skeleton className="h-9 w-40" />
      <div className="grid gap-4 lg:grid-cols-2">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-56" />
        ))}
      </div>
    </div>
  );
}
