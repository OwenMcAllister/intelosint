import { RowActions } from "@/app/components/admin/form";
import {
  NewActorButton,
  ActorAdminMenu,
} from "@/app/components/admin/entities";
import { io } from "next/cache";
import Link from "next/link";
import {
  PageHeader,
  DataTable,
  EmptyState,
  FilterSummary,
  MotivationBadge,
} from "@/app/components/records";
import { Pagination } from "@/app/components/controls";
import { Filters } from "@/app/components/actors/filters";
import { WatchButton } from "@/app/components/actors/watch";
import { createClient } from "@/app/lib/supabase/server";
import { listActors } from "@/app/lib/db/actors";
import { countActors, watchNotes } from "@/app/lib/db/actor-workspace";
import { Constants } from "@/app/types/database";
export const metadata = { title: "Actors" };
export default async function Page({ searchParams }: PageProps<"/actors">) {
  await io();
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim() : "";
  const motivation = Constants.public.Enums.actor_motivation.find(
    (m) => m === params.motivation,
  );
  const offset = Math.max(0, Number.parseInt(String(params.offset)) || 0),
    limit = Math.min(
      100,
      Math.max(1, Number.parseInt(String(params.limit)) || 20),
    );
  const client = await createClient();
  const [rows, count] = await Promise.all([
    listActors(client, { q, motivation, limit, offset }),
    countActors(client, q, motivation),
  ]);
  const notes = await watchNotes(client, rows);
  return (
    <>
      <PageHeader
        title="Actors"
        description="Browse attributed personas and the evidence connecting them."
        actions={<NewActorButton />}
      />
      <Filters q={q} motivation={motivation ?? ""} />
      <FilterSummary
        count={count}
        noun="actor"
        reset={q || motivation || offset ? "/actors" : undefined}
      />
      {rows.length > 0 && (
        <ul className="divide-y rounded-lg border sm:hidden">
          {rows.map((a) => (
            <li key={a.id} className="space-y-2 p-3">
              <Link className="font-semibold" href={"/actors/" + a.id}>
                {a.name}
              </Link>
              {a.aliases.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {a.aliases.slice(0, 2).join(" · ")}{" "}
                  {a.aliases.length > 2 && "+" + (a.aliases.length - 2)}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <MotivationBadge value={a.motivation} />
                <span>
                  {a.persona_count}{" "}
                  {a.persona_count === 1 ? "persona" : "personas"}
                </span>
                <WatchButton
                  actorName={a.name}
                  actorId={a.id}
                  onWatchlist={a.on_watchlist}
                  note={notes.get(a.id)}
                />
                <RowActions label={"Actor actions for " + a.name}>
                  <ActorAdminMenu actor={a} />
                </RowActions>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className={rows.length ? "hidden sm:block" : undefined}>
        <DataTable
          rows={rows}
          rowKey={(a) => a.id}
          empty={<EmptyState level={2} title="No actors on this page" />}
          columns={[
            {
              label: "Actor",
              cell: (a) => (
                <>
                  <Link
                    className="font-semibold hover:underline"
                    href={"/actors/" + a.id}
                  >
                    {a.name}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {a.aliases.slice(0, 2).join(" · ")}{" "}
                    {a.aliases.length > 2 && "+" + (a.aliases.length - 2)}
                  </p>
                </>
              ),
            },
            {
              label: "Motivation",
              cell: (a) => <MotivationBadge value={a.motivation} />,
            },
            { label: "Personas", cell: (a) => a.persona_count },
            {
              label: "Actions",
              cell: (a) => (
                <span
                  className="flex flex-wrap gap-1"
                  data-slot="actor-row-actions"
                >
                  <WatchButton
                    actorId={a.id}
                    actorName={a.name}
                    onWatchlist={a.on_watchlist}
                    note={notes.get(a.id)}
                  />
                  <RowActions label={"Actor actions for " + a.name}>
                    <ActorAdminMenu actor={a} />
                  </RowActions>
                </span>
              ),
            },
          ]}
        />
      </div>
      <Pagination
        offset={offset}
        limit={limit}
        hasMore={offset + limit < count}
      />
    </>
  );
}
