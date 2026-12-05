import type { WatchlistUpsertInput } from "@/app/types/api";
import { actorFields, actorShape } from "./actors";
import { type Client, type Page, range, read } from "./common";
const fields = `created_at,note,actor:threat_actors(${actorFields})` as const;
export async function listWatchlist(
  client: Client,
  userId: string,
  page: Page = {},
) {
  return read(
    await client
      .from("watchlist")
      .select(fields)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .order("actor_id")
      .range(...range(page)),
  ).map(({ actor, ...row }) => ({ ...row, actor: actorShape(actor) }));
}
export async function upsertWatchlist(
  client: Client,
  userId: string,
  actorId: string,
  input: WatchlistUpsertInput = {},
) {
  const { only_if_exists, ...values } = input;
  const table = client.from("watchlist");
  const mutation = only_if_exists
    ? table
        .update({ note: values.note ?? null })
        .eq("user_id", userId)
        .eq("actor_id", actorId)
    : table.upsert({ ...values, user_id: userId, actor_id: actorId });
  const { actor, ...row } = read(await mutation.select(fields).single());
  return { ...row, actor: { ...actorShape(actor), on_watchlist: true } };
}
export async function deleteWatchlist(
  client: Client,
  userId: string,
  actorId: string,
) {
  read(
    await client
      .from("watchlist")
      .delete()
      .eq("user_id", userId)
      .eq("actor_id", actorId)
      .select("actor_id"),
  );
}
