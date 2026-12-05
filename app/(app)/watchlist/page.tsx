import { MessageRow } from "@/app/components/dashboard/activity";
import { read } from "@/app/lib/db/common";
import { io } from "next/cache";
import Link from "next/link";
import Form from "next/form";
import { Bookmark, Radio } from "lucide-react";
import { requireUser } from "@/app/lib/api/auth";
import { listActors } from "@/app/lib/db/actors";
import { watchNotes } from "@/app/lib/db/actor-workspace";
import { watchlistPage } from "@/app/lib/db/watchlist-feed";
import {
  PageHeader,
  EmptyState,
  MotivationBadge,
  DateText,
  PersonaChip,
} from "@/app/components/records";
import { WatchButton } from "@/app/components/watchlist/watch-button";
import { WatchCard } from "@/app/components/watchlist/watch-card";
import { WatchNote } from "@/app/components/watchlist/watch-note";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Pagination } from "@/app/components/controls";

export const metadata = { title: "Watchlist" };
const sorts = [
  ["activity", "Recent activity"],
  ["name", "Name"],
  ["added", "Date added"],
] as const;
export default async function Page({ searchParams }: PageProps<"/watchlist">) {
  await io();
  const params = await searchParams;
  const sort = sorts.find(([key]) => key === params.sort)?.[0] ?? "activity";
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 160) : "";
  const { client, user } = await requireUser();
  const [{ entries, total, offset }, matches] = await Promise.all([
    watchlistPage(client, user.id, sort, Number(params.offset) || 0),
    q ? listActors(client, { q, limit: 8 }) : [],
  ]);
  const messageIds = entries.flatMap(({ activity }) =>
    activity
      .filter((event) => event.kind === "message")
      .map((event) => event.id),
  );
  const signedIds = new Set(
    messageIds.length
      ? read(
          await client
            .from("messages")
            .select("id")
            .in("id", messageIds)
            .eq("is_pgp_signed", true),
        ).map((m) => m.id)
      : [],
  );
  const matchNotes = await watchNotes(client, matches);
  const limit = 10;
  return (
    <>
      <PageHeader
        title="Watchlist"
        description="Follow actor activity and keep private research notes."
        actions={
          <Form action="/watchlist" className="flex gap-2">
            <input type="hidden" name="sort" value={sort} />
            <Input
              aria-label="Actor name or alias"
              name="q"
              defaultValue={q}
              placeholder="Find an actor"
              required
            />
            <Button>Find</Button>
          </Form>
        }
      />
      {q && (
        <section aria-label="Actor matches" className="rounded border p-4">
          <div className="flex justify-between gap-3">
            <h2 className="font-semibold">Actor matches</h2>
            <Link
              href={"/watchlist?sort=" + sort}
              className="text-sm underline"
            >
              Close results
            </Link>
          </div>
          {matches.length ? (
            matches.map((actor) => (
              <div
                key={actor.id}
                className="flex items-center justify-between gap-3 border-b py-2 last:border-0"
              >
                <Link
                  className="wrap-anywhere hover:underline"
                  href={"/actors/" + actor.id}
                >
                  {actor.name}
                </Link>
                <WatchButton
                  actorId={actor.id}
                  actorName={actor.name}
                  onWatchlist={actor.on_watchlist}
                  note={matchNotes.get(actor.id)}
                  size="sm"
                />
              </div>
            ))
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">
              No actors match this search.
            </p>
          )}
        </section>
      )}
      {!entries.length ? (
        <EmptyState
          level={2}
          title="Your watchlist is empty"
          description="Watch an actor to follow their messages and recently seen personas. Your notes are private."
          action={
            <Button asChild size="sm" className="mt-2">
              <Link href="/actors">
                <Bookmark />
                Browse actors
              </Link>
            </Button>
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">
              Watched actors{" "}
              <span className="ml-1 rounded bg-muted px-2 py-1 font-mono text-xs">
                {total}
              </span>
            </h2>
            <nav aria-label="Sort watchlist" className="flex flex-wrap gap-1">
              {sorts.map(([key, label]) => (
                <Button
                  size="sm"
                  key={key}
                  variant={key === sort ? "secondary" : "ghost"}
                  asChild
                >
                  <Link
                    aria-current={key === sort ? "page" : undefined}
                    href={{
                      pathname: "/watchlist",
                      query: { sort: key, ...(q ? { q } : {}) },
                    }}
                  >
                    {label}
                  </Link>
                </Button>
              ))}
            </nav>
          </div>
          {entries.map(({ actor, note, created_at, activity }) => (
            <WatchCard key={actor.id} name={actor.name}>
              <header className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-semibold wrap-anywhere">
                      <Link
                        className="hover:underline"
                        href={"/actors/" + actor.id}
                      >
                        {actor.name}
                      </Link>
                    </h3>
                    <MotivationBadge value={actor.motivation} />
                  </div>
                  <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>
                      {actor.persona_count}{" "}
                      {actor.persona_count === 1 ? "persona" : "personas"}
                    </span>
                    <span>
                      Added <DateText value={created_at} />
                    </span>
                    <span>
                      Record updated <DateText value={actor.updated_at} />
                    </span>
                  </p>
                </div>
                <WatchButton
                  actorId={actor.id}
                  actorName={actor.name}
                  onWatchlist
                  note={note}
                  size="sm"
                />
              </header>
              {activity.length ? (
                <ul aria-label="Recent activity" className="border-t px-4">
                  {activity.map((event) => (
                    <li
                      key={event.kind + event.id}
                      className="border-b last:border-0"
                    >
                      {event.kind === "message" ? (
                        <MessageRow
                          row={{
                            ...event.message,
                            posted_at: event.date,
                            persona: event.persona,
                            is_pgp_signed: signedIds.has(event.id),
                          }}
                        />
                      ) : (
                        <div className="flex flex-wrap items-center gap-2 py-2 text-sm">
                          <DateText value={event.date} />
                          <Radio className="size-4 text-muted-foreground" />
                          Persona seen <PersonaChip persona={event.persona} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border-t px-4 py-3 text-sm text-muted-foreground">
                  No messages or dated persona sightings recorded.
                </p>
              )}
              <WatchNote key={note ?? ""} actorId={actor.id} note={note} />
            </WatchCard>
          ))}
          {total > limit && (
            <Pagination
              limit={limit}
              offset={offset}
              hasMore={offset + limit < total}
            />
          )}
        </>
      )}
    </>
  );
}
