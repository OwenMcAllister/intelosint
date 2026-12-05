import { ApiError } from "../api/errors";
import type { PersonaCreateInput, PersonaUpdateInput } from "@/app/types/api";
import { type Client, type Page, range, read } from "./common";
import { signPersonas } from "./avatars";
import { incident, linkShape } from "./links";
type PersonaFilters = Page & {
  q?: string;
  actor_id?: string;
  platform?: string;
  unattributed?: boolean;
};

function personaQuery(
  client: Client,
  filters: PersonaFilters,
  countOnly = false,
) {
  const options = countOnly ? { head: true, count: "exact" as const } : {};
  let query = filters.q
    ? client.rpc("matching_personas", { term: filters.q }, options).select()
    : client.from("personas").select("*", options);
  if (filters.actor_id) query = query.eq("actor_id", filters.actor_id);
  if (filters.platform) query = query.eq("platform", filters.platform);
  if (filters.unattributed) query = query.is("actor_id", null);
  return query;
}
export async function countPersonas(
  client: Client,
  filters: PersonaFilters = {},
) {
  const { count, error } = await personaQuery(client, filters, true);
  if (error) throw error;
  return count ?? 0;
}
export async function listPersonas(
  client: Client,
  filters: PersonaFilters = {},
) {
  const query = personaQuery(client, filters);
  return signPersonas(
    client,
    read(
      await query
        .order("handle")
        .order("id")
        .range(...range(filters)),
    ),
  );
}
export const attachmentFields =
  "persona_id,pgp_key_id,proof,proof_url,created_at,pgp_keys(fingerprint)";
export async function getPersona(client: Client, id: string) {
  const [persona, links] = await Promise.all([
    client
      .from("personas")
      .select(`*,attachments:persona_pgp_keys(${attachmentFields})`)
      .eq("id", id)
      .single(),
    client.from("persona_links").select().or(incident(id)),
  ]);
  const { attachments, ...row } = read(persona);
  return {
    ...(await signPersonas(client, [row]))[0],
    links: read(links).map(linkShape),
    pgp_keys: attachments.map(({ pgp_keys, ...a }) => ({
      ...a,
      fingerprint: pgp_keys.fingerprint,
    })),
  };
}
export async function createPersona(client: Client, input: PersonaCreateInput) {
  return (
    await signPersonas(client, [
      read(
        await client
          .from("personas")
          .insert({ ...input, id: crypto.randomUUID() })
          .select()
          .single(),
      ),
    ])
  )[0];
}
export async function updatePersona(
  client: Client,
  id: string,
  { expected, ...input }: PersonaUpdateInput,
) {
  const result = await client.rpc("edit_personas", {
    record_id: id,
    patch: { ...input, updated_at: new Date().toISOString() },
    prior: expected ?? {},
  }).maybeSingle();
  if (!result.error && !result.data && expected) {
    read(await client.from("personas").select("id").eq("id", id).single());
    throw new ApiError(409, "stale_write", "A field you edited changed after you opened the editor.");
  }
  return (await signPersonas(client, [read(result)]))[0];
}
export async function deletePersona(client: Client, id: string) {
  const row = read(
    await client
      .from("personas")
      .delete()
      .eq("id", id)
      .select("avatar_path")
      .single(),
  );
  if (row.avatar_path) {
    const removed = await client.storage
      .from("persona-avatars")
      .remove([row.avatar_path]);
    if (removed.error) throw removed.error;
  }
}
