import { Skeleton } from "@/app/components/ui/skeleton";
export default function Loading() {
  return (
    <div role="status" aria-label="Loading actor" className="space-y-5">
      <Skeleton className="h-8 w-52" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-80 w-full" />
    </div>
  );
}
