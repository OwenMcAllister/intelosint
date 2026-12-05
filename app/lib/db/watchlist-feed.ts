import { read, type Client } from "./common";

type ActivityPersona = Pick<
  import("@/app/types/api").Persona,
  "id" | "platform" | "handle"
>;
type WatchEvent = { id: string; date: string; persona: ActivityPersona } & (
  | { kind: "seen" }
  | { kind: "message"; message: { excerpt: string | null; url: string | null } }
);
type WatchPage = {
  entries: {
    actor: import("@/app/types/api").Actor;
    created_at: string;
    note: string | null;
    activity: WatchEvent[];
  }[];
  total: number;
  offset: number;
};

export async function watchlistPage(
  client: Client,
  userId: string,
  sort: "activity" | "name" | "added",
  offset: number,
) {
  // The SQL function scopes its reads to auth.uid() regardless of caller input.
  if (!userId) throw new Error("Missing watchlist user");
  return read(
    await client.rpc("watchlist_page", {
      sort_by: sort,
      requested_offset: Math.max(
        0,
        Math.min(2147483647, Math.trunc(offset) || 0),
      ),
    }),
  ) as unknown as WatchPage;
}
