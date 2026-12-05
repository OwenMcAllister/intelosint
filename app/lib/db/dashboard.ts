import { Constants } from "@/app/types/database";
import { type Client, type Page, read, range } from "./common";
import { actorFields, actorShape } from "./actors";
import { messageShape } from "./messages";
import { signPersonas } from "./avatars";
import { linkShape } from "./links";

async function count(
  client: Client,
  table:
    | "threat_actors"
    | "personas"
    | "messages"
    | "persona_links"
    | "pgp_keys",
) {
  const query = client.from(table).select("id", { count: "exact", head: true });
  const result = await query;
  if (result.error) throw result.error;
  return result.count ?? 0;
}
export async function getDatasetCounts(client: Client) {
  const [actors, personas, messages, links, pgp_keys] = await Promise.all(
    (
      [
        "threat_actors",
        "personas",
        "messages",
        "persona_links",
        "pgp_keys",
      ] as const
    ).map((t) => count(client, t)),
  );
  return { actors, personas, messages, links, pgp_keys };
}
export async function getMotivationBreakdown(client: Client) {
  const counts = read(await client.from("motivation_counts").select());
  return Constants.public.Enums.actor_motivation.map((motivation) => ({
    motivation,
    count: counts.find((row) => row.motivation === motivation)?.count ?? 0,
  }));
}
export async function listRecentlyUpdatedActors(
  client: Client,
  page: Page = {},
) {
  return read(
    await client
      .from("threat_actors")
      .select(actorFields)
      .order("activity_time", { ascending: false })
      .order("id")
      .range(...range(page)),
  ).map(actorShape);
}
export async function listPlatforms(client: Client) {
  return read(
    await client
      .from("platform_counts")
      .select()
      .order("count", { ascending: false })
      .order("platform"),
  );
}
export async function listActorLinks(
  client: Client,
  actorId: string,
  page: Page = {},
) {
  const ids = read(
    await client.from("personas").select("id").eq("actor_id", actorId),
  ).map((r) => r.id);
  if (!ids.length) return [];
  const list = "(" + ids.join(",") + ")";
  const rows = read(
    await client
      .from("persona_links")
      .select(
        "*,source:personas!source_persona_id(*),target:personas!target_persona_id(*)",
      )
      .or(`source_persona_id.in.${list},target_persona_id.in.${list}`)
      .order("id")
      .range(...range(page)),
  );
  const signed = await signPersonas(
    client,
    rows.flatMap((r) => [r.source!, r.target!]),
  );
  return rows.map((r, i) => ({
    ...linkShape(r),
    source: signed[i * 2],
    target: signed[i * 2 + 1],
  }));
}
const context =
  "*,persona:personas!inner(id,platform,handle,actor:threat_actors!inner(id,name))";
export async function listActorMessages(
  client: Client,
  actorId: string,
  page: Page = {},
) {
  const rows = read(
    await client
      .from("messages")
      .select(context)
      .eq("persona.actor.id", actorId)
      .order("posted_at", { ascending: false })
      .order("id")
      .range(...range(page)),
  );
  return rows.map(({ persona, ...r }) => ({
    ...messageShape(r),
    persona: {
      id: persona.id,
      handle: persona.handle,
      platform: persona.platform,
    },
    actor: persona.actor,
  }));
}
export async function listWatchedMessages(
  client: Client,
  userId: string,
  page: Page = {},
) {
  const rows = read(
    await client
      .from("messages")
      .select(
        "*,persona:personas!inner(id,platform,handle,actor:threat_actors!inner(id,name,watchlist!inner(user_id)))",
      )
      .eq("persona.actor.watchlist.user_id", userId)
      .order("posted_at", { ascending: false })
      .order("id")
      .range(...range(page)),
  );
  return rows.map(({ persona, ...r }) => ({
    ...messageShape(r),
    persona: {
      id: persona.id,
      handle: persona.handle,
      platform: persona.platform,
    },
    actor: { id: persona.actor.id, name: persona.actor.name },
  }));
}
