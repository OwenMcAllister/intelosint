import { io } from "next/cache";
import { Suspense } from "react";
import { Skeleton } from "@/app/components/ui/skeleton";
import Link from "next/link";
import {
  PageHeader,
  DateText,
  MotivationBadge,
} from "@/app/components/records";
import { Activity } from "@/app/components/dashboard/activity";
import { requireUser } from "@/app/lib/api/auth";
import {
  getDatasetCounts,
  getMotivationBreakdown,
  listRecentlyUpdatedActors,
  listActorMessages,
} from "@/app/lib/db/dashboard";
import { latestMessages } from "@/app/lib/db/actor-workspace";
import { listWatchlist } from "@/app/lib/db/watchlist";
export const metadata = { title: "Dashboard" };
const frame = "min-w-0 rounded-lg border p-4 space-y-3";
export default function Page() {
  return (
    <Suspense
      fallback={
        <div role="status" aria-label="Loading dashboard" className="space-y-5">
          <Skeleton className="h-8 w-40" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
          <Skeleton className="h-48" />
        </div>
      }
    >
      <Dashboard />
    </Suspense>
  );
}
async function Dashboard() {
  await io();
  const { client, user } = await requireUser();
  const [counts, motivations, recent, watched, messages] = await Promise.all([
    getDatasetCounts(client),
    getMotivationBreakdown(client),
    listRecentlyUpdatedActors(client, { limit: 5 }),
    listWatchlist(client, user.id, { limit: 3 }),
    latestMessages(client),
  ]);
  const activity = await Promise.all(
    watched.map((w) => listActorMessages(client, w.actor.id, { limit: 1 })),
  );
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Dataset overview and recent activity."
        actions={
          <Link className="text-sm underline" href="/actors">
            Browse actors →
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {Object.entries(counts).map(([label, count]) => (
          <div key={label} className="rounded-lg border p-4">
            <p className="text-xs capitalize text-muted-foreground">
              {label === "pgp_keys" ? "PGP keys" : label}
            </p>
            <strong className="text-2xl tabular-nums">{count}</strong>
          </div>
        ))}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className={frame}>
          <h2 className="font-semibold">Recently updated actors</h2>
          {recent.map((a) => (
            <div
              key={a.id}
              className="flex justify-between gap-3 border-t pt-2 text-sm"
            >
              <Link href={"/actors/" + a.id}>{a.name}</Link>
              <DateText value={a.updated_at} />
            </div>
          ))}
          {!recent.length && "No actors recorded."}
        </section>
        <section className={frame}>
          <h2 className="font-semibold">Motivation breakdown</h2>
          {motivations.map((m) => (
            <Link
              className="flex items-center justify-between border-t pt-2 text-sm"
              key={m.motivation}
              href={"/actors?motivation=" + m.motivation}
            >
              <MotivationBadge value={m.motivation} />
              {m.count}
            </Link>
          ))}
        </section>
        <section className={frame}>
          <h2 className="font-semibold">Your watchlist</h2>
          {watched.length ? (
            watched.map(({ actor }, i) => (
              <div key={actor.id}>
                <Link href={"/actors/" + actor.id}>{actor.name}</Link>
                <Activity rows={activity[i]} />
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">
              Watch an actor to see their latest activity here.
            </p>
          )}
          <Link className="text-sm underline" href="/watchlist">
            Open watchlist
          </Link>
        </section>
        <section className={frame + " order-first lg:order-none"}>
          <h2 className="font-semibold">Latest messages</h2>
          <Activity rows={messages} />
        </section>
      </div>
    </>
  );
}
