import { io } from "next/cache";
import Link from "next/link";
import { PageHeader, EmptyState } from "@/app/components/records";
import { Button } from "@/app/components/ui/button";
import {
  field,
  control,
  Section,
} from "@/app/components/personas/record-layout";
import { groups, Highlight } from "@/app/components/search/results";
import { searchRecords } from "@/app/lib/db/search";
import { createClient } from "@/app/lib/supabase/server";
export const metadata = { title: "Search records" };
export default async function Page({ searchParams }: PageProps<"/search">) {
  await io();
  const q = field(await searchParams, "q");
  const sections =
    q.length >= 2
      ? groups(await searchRecords(await createClient(), q, { limit: 1000 }), q)
      : [];
  return (
    <>
      <PageHeader
        title="Search records"
        description="Find actors by name or alias, personas by handle, and keys by fingerprint."
      />
      <form key={q} className="flex gap-2">
        <input
          className={control + " min-w-0 grow sm:max-w-lg"}
          name="q"
          aria-label="Search records"
          placeholder="Name, handle or fingerprint"
          defaultValue={q}
        />
        <Button>Search</Button>
      </form>
      {q.length < 2 ? (
        <EmptyState level={2} title="Type at least 2 characters" />
      ) : sections.every((g) => !g.rows.length) ? (
        <EmptyState
          level={2}
          title="No matching records"
          description="Try an actor alias, a shorter handle, or the last 16 characters of a fingerprint."
        />
      ) : (
        sections
          .filter((g) => g.rows.length)
          .map((g) => (
            <Section key={g.title} title={g.title + " · " + g.rows.length}>
              {g.rows.map((r) => (
                <Link
                  className="flex flex-wrap items-center gap-2 px-4 py-3 hover:bg-accent"
                  href={r.path}
                  key={r.path}
                >
                  <span
                    className={
                      g.title === "Actors" ? "font-medium" : "font-mono"
                    }
                  >
                    <Highlight value={r.label} q={q} />
                  </span>
                  <span className="text-xs text-muted-foreground">
                    <Highlight value={r.context} q={q} />
                  </span>
                </Link>
              ))}
            </Section>
          ))
      )}
    </>
  );
}
