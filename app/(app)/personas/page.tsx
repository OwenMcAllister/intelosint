import { RowActions } from "@/app/components/admin/form";
import { PersonaEditor } from "@/app/components/admin/entities";
import { io } from "next/cache";
import {
  PageHeader,
  PlatformBadge,
  ActorChip,
  Handle,
  DateText,
  EmptyState,
  FilterSummary,
} from "@/app/components/records";
import Link from "next/link";
import { DirectoryFilters } from "@/app/components/directory-filters";
import { Pagination } from "@/app/components/controls";
import {
  field,
  paging,
  control,
  Source,
} from "@/app/components/personas/record-layout";
import { countPersonas, listPersonas } from "@/app/lib/db/personas";
import { listPlatforms } from "@/app/lib/db/dashboard";
import { actorNames } from "@/app/lib/db/persona-evidence";
import { createClient } from "@/app/lib/supabase/server";
export const metadata = { title: "Personas" };
export default async function Page({ searchParams }: PageProps<"/personas">) {
  await io();
  const [params, client] = await Promise.all([searchParams, createClient()]);
  const { limit, offset } = paging(params),
    q = field(params, "q"),
    platform = field(params, "platform"),
    unattributed = field(params, "unattributed") === "true";
  const [rows, platforms, count] = await Promise.all([
    listPersonas(client, {
      q,
      platform,
      unattributed,
      limit: limit + 1,
      offset,
    }),
    listPlatforms(client),
    countPersonas(client, { q, platform, unattributed }),
  ]);
  const page = rows.slice(0, limit),
    actors = await actorNames(
      client,
      page.map((p) => p.actor_id),
    );
  return (
    <>
      <PageHeader
        title="Personas"
        description="Browse handles, platforms and recorded attributions."
        actions={
          <PersonaEditor platforms={platforms.map((row) => row.platform)} />
        }
      />
      <DirectoryFilters>
        <input
          className={control}
          name="q"
          aria-label="Handle"
          placeholder="Find a handle"
          defaultValue={q}
        />
        <select
          className={control}
          name="platform"
          aria-label="Platform"
          defaultValue={platform}
        >
          <option value="">All platforms</option>
          {platforms.map((p) => (
            <option key={p.platform} value={p.platform}>
              {p.platform} ({p.count})
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="unattributed"
            value="true"
            defaultChecked={unattributed}
          />
          Unattributed only
        </label>
      </DirectoryFilters>
      <FilterSummary
        count={count}
        noun="persona"
        reset={
          q || platform || unattributed || offset ? "/personas" : undefined
        }
      />
      {page.length ? (
        <div className="divide-y rounded-lg border">
          <div className="hidden gap-3 bg-muted/40 px-4 py-2 text-xs text-muted-foreground md:grid md:grid-cols-[2fr_1.5fr_1fr_1fr_1fr]">
            {[
              "Handle / platform",
              "Actor",
              "First seen",
              "Last seen",
              "Profile",
            ].map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
          {page.map((p) => {
            const actor = actors.get(p.actor_id ?? "");
            return (
              <article
                key={p.id}
                className="grid items-center gap-3 p-4 md:grid-cols-[2fr_1.5fr_1fr_1fr_1fr]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    className="font-semibold hover:underline"
                    href={"/personas/" + p.id}
                  >
                    <Handle value={p.handle} />
                  </Link>
                  <PlatformBadge platform={p.platform} />
                </div>
                <div>
                  {actor ? <ActorChip actor={actor} /> : "Unattributed"}
                </div>
                <div className="flex gap-2 text-xs text-muted-foreground md:contents">
                  <span className="md:hidden">First seen</span>
                  <DateText value={p.first_seen} />
                  <span className="md:hidden">Last seen</span>
                  <DateText value={p.last_seen} />
                </div>
                <div>
                  <Source url={p.profile_url} label="Profile" />
                  <RowActions label={"Persona actions for " + p.handle}>
                    <PersonaEditor
                      persona={p}
                      actorName={actors.get(p.actor_id ?? "")?.name}
                      platforms={platforms.map((row) => row.platform)}
                    />
                  </RowActions>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState
          level={2}
          title="No personas found"
          description="Try another handle or change the platform filter."
        />
      )}
      <Pagination {...{ limit, offset }} hasMore={rows.length > limit} />
    </>
  );
}
