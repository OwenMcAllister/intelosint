import { ApiError } from "../api/errors";
import type {
  Link,
  LinkCreateInput,
  LinkType,
  LinkUpdateInput,
} from "@/app/types/api";
import type { Tables } from "@/app/types/database";
import { type Client, type Page, range, read } from "./common";
export function linkShape(row: Tables<"persona_links">): Link {
  if (!row.source_persona_id || !row.target_persona_id)
    throw new Error("Missing link endpoint");
  return {
    ...row,
    source_persona_id: row.source_persona_id,
    target_persona_id: row.target_persona_id,
  };
}
export function incident(id: string) {
  return `source_persona_id.eq.${id},target_persona_id.eq.${id}`;
}
export async function listLinks(
  client: Client,
  filters: Page & { persona_id?: string; link_type?: LinkType } = {},
) {
  let query = client.from("persona_links").select();
  if (filters.persona_id) query = query.or(incident(filters.persona_id));
  if (filters.link_type) query = query.eq("link_type", filters.link_type);
  return read(await query.order("id").range(...range(filters))).map(linkShape);
}
export async function createLink(
  client: Client,
  { persona_a_id, persona_b_id, ...input }: LinkCreateInput,
) {
  return linkShape(
    read(
      await client
        .from("persona_links")
        .insert({
          ...input,
          source_persona_id: persona_a_id,
          target_persona_id: persona_b_id,
        })
        .select()
        .single(),
    ),
  );
}
export async function updateLink(
  client: Client,
  id: string,
  { expected, ...input }: LinkUpdateInput,
) {
  const result = await client.rpc("edit_persona_links", {
    record_id: id,
    patch: input,
    prior: expected ?? {},
  }).maybeSingle();
  if (!result.error && !result.data && expected) {
    read(await client.from("persona_links").select("id").eq("id", id).single());
    throw new ApiError(409, "stale_write", "A field you edited changed after you opened the editor.");
  }
  return linkShape(read(result));
}
export async function deleteLink(client: Client, id: string) {
  read(
    await client
      .from("persona_links")
      .delete()
      .eq("id", id)
      .select("id")
      .single(),
  );
}
