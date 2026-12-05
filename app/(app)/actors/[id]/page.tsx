import Link from "next/link";
import { RowActions } from "@/app/components/admin/form";
import {
  ActorAdminMenu,
  PersonaEditor,
  DeletePersonaButton,
  LinkEditor,
  LinkAdminMenu,
} from "@/app/components/admin/entities";
import { getCurrentProfile } from "@/app/lib/session";
import { io } from "next/cache";
import { notFound } from "next/navigation";
import { createClient } from "@/app/lib/supabase/server";
import { getActor } from "@/app/lib/db/actors";
import { getActorGraph } from "@/app/lib/db/graph";
import {
  listPlatforms,
  listActorLinks,
  listActorMessages,
} from "@/app/lib/db/dashboard";
import {
  personaDependencyCounts,
  keyCounts,
  watchNotes,
  candidateLinks,
} from "@/app/lib/db/actor-workspace";
import { ApiError } from "@/app/lib/api/errors";
import {
  PageHeader,
  DateText,
  DataTable,
  PersonaChip,
  MotivationBadge,
  LinkTypeBadge,
  PlatformBadge,
  EmptyState,
} from "@/app/components/records";
import { WatchButton } from "@/app/components/actors/watch";
import { Activity } from "@/app/components/dashboard/activity";
import { Source, Citations } from "@/app/components/personas/record-layout";
import { PersonaMap } from "@/app/components/graph/map-loader";
export const metadata = { title: "Actor record" };
export default async function Page({
  params,
  searchParams,
}: PageProps<"/actors/[id]">) {
  await io();
  const { id } = await params;
  if (!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) notFound();
  const client = await createClient();
  const actor = await getActor(client, id).catch((e) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  const admin = (await getCurrentProfile())?.is_admin;
  const expanded = (await searchParams).activity === "all";
  const { count, error } = await client
    .from("messages")
    .select("id,personas!inner(actor_id)", { head: true, count: "exact" })
    .eq("personas.actor_id", id);
  if (error) throw error;
  const messageCount = count ?? 0;
  const [graph, links, messages, keys, notes, platformRows, counts] =
    await Promise.all([
      getActorGraph(client, id),
      listActorLinks(client, id, { limit: 1000 }),
      expanded
        ? Promise.all(
            Array.from({ length: Math.ceil(messageCount / 500) }, (_, index) =>
              listActorMessages(client, id, {
                offset: index * 500,
                limit: 500,
              }),
            ),
          ).then((pages) => pages.flat())
        : listActorMessages(client, id, { limit: 8 }),
      keyCounts(
        client,
        actor.personas.map((p) => p.id),
      ),
      watchNotes(client, [actor]),
      admin ? listPlatforms(client) : [],
      admin
        ? personaDependencyCounts(
            client,
            actor.personas.map((p) => p.id),
          )
        : new Map<string, { messageCount: number; linkCount: number }>(),
    ]);
  const platforms = platformRows.map((p) => p.platform);
  const candidates = graph.nodes.filter((n) => !n.attributed).map((n) => n.id);
  const extraLinks = await candidateLinks(client, candidates);
  return (
    <>
      <PageHeader
        title={actor.name}
        actions={
          <span className="flex flex-wrap gap-2" data-slot="actor-actions">
            <WatchButton
              actorName={actor.name}
              actorId={id}
              onWatchlist={actor.on_watchlist}
              note={notes.get(actor.id)}
            />
            <ActorAdminMenu actor={actor} />
          </span>
        }
      />
      <div className="space-y-2 text-sm">
        <MotivationBadge value={actor.motivation} />
        {actor.aliases.length > 0 && (
          <p className="wrap-anywhere">
            <strong>Aliases</strong> · {actor.aliases.join(" · ")}
          </p>
        )}
        <div className="whitespace-pre-wrap wrap-anywhere">
          <Citations text={actor.summary ?? "No summary recorded."} />
        </div>
      </div>
      <PersonaMap
        key={id}
        graph={graph}
        links={[...links, ...extraLinks]}
        personas={[
          ...actor.personas,
          ...links
            .flatMap((l) => [l.source, l.target])
            .filter((p) => candidates.includes(p.id)),
        ]}
      />
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Personas</h2>
          <PersonaEditor
            actorId={id}
            actorName={actor.name}
            platforms={platforms}
          />
        </div>
        <DataTable
          rows={actor.personas}
          rowKey={(p) => p.id}
          empty={<EmptyState level={2} title="No attributed personas" />}
          columns={[
            {
              label: "Platform",
              cell: (p) => <PlatformBadge platform={p.platform} />,
            },
            { label: "Handle", cell: (p) => <PersonaChip persona={p} /> },
            {
              label: "Profile",
              cell: (p) => <Source url={p.profile_url} label="Profile" />,
            },
            {
              label: "First seen",
              cell: (p) => <DateText value={p.first_seen} />,
            },
            {
              label: "Last seen",
              cell: (p) => <DateText value={p.last_seen} />,
            },
            { label: "Keys", cell: (p) => keys.get(p.id) ?? 0 },
            ...(admin
              ? [
                  {
                    label: "Actions",
                    cell: (p: (typeof actor.personas)[number]) => {
                      const dependencies = counts.get(p.id);
                      return (
                        <RowActions label={"Persona actions for " + p.handle}>
                          <PersonaEditor
                            persona={p}
                            actorName={actor.name}
                            platforms={platforms}
                          />
                          {dependencies && (
                            <DeletePersonaButton
                              persona={p}
                              keyCount={keys.get(p.id) ?? 0}
                              {...dependencies}
                            />
                          )}
                        </RowActions>
                      );
                    },
                  },
                ]
              : []),
          ]}
        />
      </section>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Links</h2>
          {actor.personas.length > 0 && (
            <LinkEditor
              sources={actor.personas.map((p) => ({
                value: p.id,
                label: p.handle + " · " + p.platform,
              }))}
            />
          )}
        </div>
        <DataTable
          rows={links}
          rowKey={(l) => l.id}
          empty={<EmptyState level={2} title="No evidence links recorded" />}
          columns={[
            {
              label: "Source",
              cell: (l) => <PersonaChip persona={l.source} />,
            },
            {
              label: "Target",
              cell: (l) => <PersonaChip persona={l.target} />,
            },
            {
              label: "Type",
              cell: (l) => <LinkTypeBadge value={l.link_type} />,
            },
            {
              label: "Rationale",
              cell: (l) => (
                <p className="min-w-52 max-w-[80ch] whitespace-pre-wrap">
                  {l.rationale}
                </p>
              ),
            },
            {
              label: "Evidence",
              cell: (l) => (
                <Source url={l.evidence_url} label="Evidence source" />
              ),
            },
            ...(admin
              ? [
                  {
                    label: "Actions",
                    cell: (l: (typeof links)[number]) => (
                      <RowActions label="Link actions">
                        <LinkAdminMenu link={l} />
                      </RowActions>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </section>
      <section id="activity">
        <h2 className="font-semibold">Activity</h2>
        <Activity rows={messages} />
        {messageCount > 8 && (
          <Link
            className="text-sm underline underline-offset-4"
            href={
              expanded
                ? "/actors/" + id + "#activity"
                : "?activity=all#activity"
            }
          >
            {expanded ? "Show latest 8" : "Show all " + messageCount}
          </Link>
        )}
      </section>
    </>
  );
}
