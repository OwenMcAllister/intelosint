export default function Loading() {
  return (
    <div
      aria-label="Loading bulk import"
      className="space-y-5 animate-pulse motion-reduce:animate-none"
    >
      <div className="h-9 w-48 rounded bg-muted" />
      <div className="h-4 w-2/3 rounded bg-muted" />
      <div className="h-36 rounded-lg border bg-muted/50" />
      <div className="h-12 rounded-lg border" />
    </div>
  );
}
