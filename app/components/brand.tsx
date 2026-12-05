export function Brand() {
  return (
    <span className="inline-flex items-center gap-2 font-semibold tracking-tight">
      <svg aria-hidden className="size-7 shrink-0" viewBox="0 0 32 32">
        <rect width="32" height="32" rx="4" fill="currentColor" />
        <path
          d="M7 23V9h5m13 0v14h-5M12 20l8-8m-8 0h3m2 8h3"
          stroke="var(--background)"
          strokeWidth="2.4"
          fill="none"
        />
      </svg>
      <span className="group-data-[collapsible=icon]:hidden">Intelosint</span>
    </span>
  );
}
