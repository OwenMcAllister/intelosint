import { ApiError } from "../api/errors";
import type {
  Actor,
  ActorCreateInput,
  ActorUpdateInput,
  Motivation,
} from "@/app/types/api";
import { read, range, type Client, type Page } from "./common";
import { signPersonas } from "./avatars";

export const actorFields =
  "id,name,aliases,summary,motivation,created_at,updated_at,persona_count:personas(count),watched:watchlist(count)";
type ActorRecord = Omit<
  Actor,
  "updated_at" | "persona_count" | "on_watchlist"
> & {
  updated_at: string | null;
  persona_count: { count: number }[];
  watched: { count: number }[];
};
export function actorShape({
  watched,
  persona_count,
  ...row
}: ActorRecord): Actor {
  return {
    ...row,
    updated_at: row.updated_at ?? row.created_at,
    persona_count: persona_count[0].count,
    on_watchlist: watched[0].count > 0,
  };
}
export async function listActors(
  client: Client,
  filters: Page & { q?: string; motivation?: Motivation } = {},
) {
  let query = filters.q
    ? client.rpc("matching_actors", { term: filters.q }).select(actorFields)
    : client.from("threat_actors").select(actorFields);
  if (filters.motivation) query = query.eq("motivation", filters.motivation);
  return read(
    await query
      .order("name")
      .order("id")
      .range(...range(filters)),
  ).map(actorShape);
}
export async function getActor(client: Client, id: string) {
  const { members, ...actor } = read(
    await client
      .from("threat_actors")
      .select(`${actorFields},members:personas(*)`)
      .eq("id", id)
      .single(),
  );
  return {
    ...actorShape(actor),
    personas: await signPersonas(client, members),
  };
}
export async function createActor(client: Client, input: ActorCreateInput) {
  return actorShape(
    read(
      await client
        .from("threat_actors")
        .insert({ ...input, aliases: input.aliases ?? [] })
        .select(actorFields)
        .single(),
    ),
  );
}
export async function updateActor(
  client: Client,
  id: string,
  input: ActorUpdateInput,
) {
  const { expected_updated_at, ...values } = input;
  let mutation = client
    .from("threat_actors")
    .update({
      ...values,
      updated_at: new Date(
        Math.max(
          Date.now(),
          expected_updated_at ? Date.parse(expected_updated_at) + 1 : 0,
        ),
      ).toISOString(),
    })
    .eq("id", id);
  if (expected_updated_at)
    mutation = mutation.or(
      `updated_at.eq.${expected_updated_at},and(updated_at.is.null,created_at.eq.${expected_updated_at})`,
    );
  const result = await mutation.select(actorFields).single();
  if (expected_updated_at && result.error?.code === "PGRST116")
    throw new ApiError(
      409,
      "stale_write",
      "This actor changed. Reload before saving.",
    );
  return actorShape(read(result));
}
export async function deleteActor(client: Client, id: string) {
  read(
    await client
      .from("threat_actors")
      .delete()
      .eq("id", id)
      .select("id")
      .single(),
  );
}
