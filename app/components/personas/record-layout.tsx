import { ExternalLink } from "lucide-react";
import { notFound } from "next/navigation";
import { ApiError } from "@/app/lib/api/errors";

export type Query = Record<string, string | string[] | undefined>;
export function field(q: Query, key: string) {
  const v = q[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
}
export function paging(q: Query) {
  const integer = (key: string, fallback: number) => {
    const v = Number(field(q, key));
    return Number.isSafeInteger(v) && v > 0 ? v : fallback;
  };
  return {
    limit: Math.min(integer("limit", 25), 100),
    offset: integer("offset", 0),
  };
}
export async function detail<T>(id: string, load: () => Promise<T>) {
  if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) notFound();
  try {
    return await load();
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
}
export function Source({
  url,
  label,
}: {
  url?: string | null;
  label?: string;
}) {
  if (!url) return null;
  if (!/^https?:\/\//i.test(url))
    return <span className="wrap-anywhere">{url}</span>;
  return (
    <a
      className="inline-flex items-baseline gap-1 text-sm underline underline-offset-4 wrap-anywhere"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >
      {label || url}
      <ExternalLink className="size-3 shrink-0" aria-hidden />
    </a>
  );
}
export function Section({
  actions,
  title,
  children,
}: {
  title: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-lg border">
      <header className="flex items-center justify-between gap-2 border-b bg-muted/40 px-4 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {actions}
      </header>
      <div className="divide-y text-sm wrap-anywhere">{children}</div>
    </section>
  );
}
export const control =
  "h-9 max-w-full rounded-md border bg-background px-3 text-sm";

export function Citations({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line, i) => (
        <p key={i} className="max-w-[80ch] whitespace-pre-wrap wrap-anywhere">
          {line
            .split(/(https?:\/\/[^\s]+)/g)
            .map((part, j) =>
              /^https?:/.test(part) ? <Source key={j} url={part} /> : part,
            )}
        </p>
      ))}
    </>
  );
}
