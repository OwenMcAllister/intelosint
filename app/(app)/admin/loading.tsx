export default function Loading() {
  return (
    <div
      aria-label="Loading administration"
      className="space-y-5 animate-pulse motion-reduce:animate-none"
    >
      <div className="h-9 w-48 rounded bg-muted" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="h-24 rounded-lg border bg-muted/50" />
        ))}
      </div>
      <div className="h-20 rounded-lg border" />
    </div>
  );
}
