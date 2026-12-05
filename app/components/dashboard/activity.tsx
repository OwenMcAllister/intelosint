import Link from "next/link";
import { PersonaChip, DateText } from "../records";
import type { Message, Persona } from "@/app/types/api";
export function Source({ url, label }: { url: string | null; label?: string }) {
  return url && /^https?:\/\//i.test(url) ? (
    <a
      className="break-all underline underline-offset-2"
      href={url}
      target="_blank"
      rel="noreferrer"
    >
      {label ?? url}
    </a>
  ) : null;
}
type Entry = Pick<
  Message,
  "id" | "posted_at" | "is_pgp_signed" | "excerpt" | "url"
> & { persona: Pick<Persona, "id" | "platform" | "handle"> };
export function MessageRow({
  row,
  actions,
}: {
  row: Omit<Entry, "id"> & { signing_key_id?: string | null };
  actions?: React.ReactNode;
}) {
  const source = row.url && URL.canParse(row.url) ? new URL(row.url) : null;
  return (
    <div className="min-w-0 py-1.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <DateText value={row.posted_at} />
        <PersonaChip persona={row.persona} />
        {row.is_pgp_signed &&
          (row.signing_key_id ? (
            <Link
              className="text-xs underline"
              href={"/pgp-keys/" + row.signing_key_id}
            >
              Signed · Signing key
            </Link>
          ) : (
            <strong className="text-xs">PGP signed</strong>
          ))}
        {source && /^https?:$/.test(source.protocol) ? (
          <Source url={row.url} label={source.host + " ↗"} />
        ) : (
          row.url && (
            <span className="max-w-[80ch] wrap-anywhere text-muted-foreground">
              {row.url}
            </span>
          )
        )}
        {actions}
      </div>
      {row.excerpt && (
        <blockquote className="mt-1 max-w-[80ch] whitespace-pre-wrap wrap-anywhere">
          {row.excerpt}
        </blockquote>
      )}
    </div>
  );
}

export function Activity({ rows }: { rows: Entry[] }) {
  return rows.length ? (
    <ul className="divide-y">
      {rows.map((row) => (
        <li key={row.id}>
          <MessageRow row={row} />
        </li>
      ))}
    </ul>
  ) : (
    <p className="text-sm text-muted-foreground">No messages recorded.</p>
  );
}
