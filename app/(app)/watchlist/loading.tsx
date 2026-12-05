import { Skeleton } from "@/app/components/ui/skeleton";
export default function Loading() {
  return (
    <div role="status" aria-label="Loading watchlist" className="space-y-4">
      <Skeleton className="h-9 w-40" />
      <Skeleton className="h-8 w-64" />
      {[1, 2].map((n) => (
        <Skeleton key={n} className="h-48 w-full" />
      ))}
    </div>
  );
}
