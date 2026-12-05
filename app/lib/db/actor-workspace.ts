import { read, type Client } from "./common";
import { linkShape } from "./links";
import type { Actor, Motivation } from "@/app/types/api";

export async function countActors(
  client: Client,
  q: string,
  motivation?: Motivation,
) {
  let query = q
    ? client
        .rpc("matching_actors", { term: q }, { count: "exact", head: true })
        .select("id")
    : client.from("threat_actors").select("id", { count: "exact", head: true });
  if (motivation) query = query.eq("motivation", motivation);
  const result = await query;
  if (result.error) throw result.error;
  return result.count ?? 0;
}
export async function latestMessages(client: Client) {
  return read(
    await client
      .from("messages")
      .select(
        "id,excerpt,url,posted_at,is_pgp_signed,persona:personas!inner(id,platform,handle)",
      )
      .order("posted_at", { ascending: false })
      .order("id")
      .limit(6),
  );
}
export async function keyCounts(client: Client, ids: string[]) {
  if (!ids.length) return new Map<string, number>();
  const rows = read(
    await client
      .from("personas")
      .select("id,keys:persona_pgp_keys(count)")
      .in("id", ids),
  );
  return new Map(rows.map((row) => [row.id, row.keys[0].count]));
}

export async function watchNotes(client: Client, actors: Actor[]) {
  const ids = actors.filter((a) => a.on_watchlist).map((a) => a.id);
  if (!ids.length) return new Map<string, string | null>();
  const rows = read(
    await client.from("watchlist").select("actor_id,note").in("actor_id", ids),
  );
  return new Map(rows.map((row) => [row.actor_id, row.note]));
}
export async function candidateLinks(client: Client, ids: string[]) {
  if (ids.length < 2) return [];
  return read(
    await client
      .from("persona_links")
      .select()
      .in("source_persona_id", ids)
      .in("target_persona_id", ids),
  ).map(linkShape);
}

export async function personaDependencyCounts(client: Client, ids: string[]) {
  const rows = ids.length
    ? read(
        await client
          .from("personas")
          .select(
            "id,messages(count),outgoing:persona_links!source_persona_id(count),incoming:persona_links!target_persona_id(count)",
          )
          .in("id", ids),
      )
    : [];
  return new Map(
    rows.map((row) => [
      row.id,
      {
        messageCount: row.messages[0].count,
        linkCount: row.outgoing[0].count + row.incoming[0].count,
      },
    ]),
  );
}
