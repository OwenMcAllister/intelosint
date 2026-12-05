import type { SearchResults } from "@/app/types/api";
import { displayHandle, groupFingerprint } from "@/app/lib/format";
export function groups(data: SearchResults, q: string) {
  return [
    {
      title: "Actors",
      rows: data.actors.map((a) => ({
        label: a.name,
        context: a.aliases
          .filter((s) => s.toLowerCase().includes(q.toLowerCase()))
          .join(", "),
        path: "/actors/" + a.id,
      })),
    },
    {
      title: "Personas",
      rows: data.personas.map((p) => ({
        label: displayHandle(p.handle),
        context: p.platform,
        path: "/personas/" + p.id,
      })),
    },
    {
      title: "PGP keys",
      rows: data.pgp_keys.map((k) => ({
        label: groupFingerprint(k.fingerprint),
        context: "Fingerprint",
        path: "/pgp-keys/" + k.id,
      })),
    },
  ];
}
export function Highlight({ value, q }: { value: string; q: string }) {
  const needle = /^(?:[A-F0-9]{4} ){3,}[A-F0-9]{4}$/i.test(value)
    ? groupFingerprint(q.replace(/^0x/i, ""))
    : q;
  const index = value.toLowerCase().indexOf(needle.toLowerCase());
  if (!q || index < 0) return <>{value}</>;
  return (
    <>
      {value.slice(0, index)}
      <mark className="rounded-sm bg-accent px-px font-semibold text-accent-foreground">
        {value.slice(index, index + needle.length)}
      </mark>
      {value.slice(index + needle.length)}
    </>
  );
}
