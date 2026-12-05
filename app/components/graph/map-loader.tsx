"use client";
import dynamic from "next/dynamic";
export const PersonaMap = dynamic(() => import("./persona-map"), {
  ssr: false,
  loading: () => (
    <div role="status" className="h-80 animate-pulse rounded border bg-muted">
      Loading persona map…
    </div>
  ),
});
