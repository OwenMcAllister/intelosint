import type { Message, MessageCreateInput } from "@/app/types/api";
import type { Tables, Json } from "@/app/types/database";
import { type Client, type Page, range, read } from "./common";
export function messageShape(row: Tables<"messages">): Message {
  return {
    ...row,
    metadata:
      typeof row.metadata === "object" && !Array.isArray(row.metadata)
        ? row.metadata
        : {},
  };
}
export async function listMessages(
  client: Client,
  id: string,
  filters: Page & { signed?: boolean } = {},
) {
  read(await client.from("personas").select("id").eq("id", id).single());
  let query = client.from("messages").select().eq("persona_id", id);
  if (filters.signed !== undefined)
    query = query.eq("is_pgp_signed", filters.signed);
  return read(
    await query
      .order("posted_at", { ascending: false })
      .order("id")
      .range(...range(filters)),
  ).map(messageShape);
}
export async function createMessage(
  client: Client,
  id: string,
  {
    import_deduplicate,
    ...input
  }: MessageCreateInput & { import_deduplicate?: boolean },
) {
  const insert = client.from("messages").insert({
    ...input,
    metadata: (input.metadata ?? {}) as NonNullable<Json>,
    persona_id: id,
    signing_key_id: input.signing_key_id ?? null,
  }).select().single();
  if (import_deduplicate) insert.setHeader("x-deduplicate-message", "true");
  return messageShape(read(await insert));
}
export async function deleteMessage(client: Client, id: string) {
  read(
    await client.from("messages").delete().eq("id", id).select("id").single(),
  );
}

export async function countPersonaMessages(client: Client, id: string) {
  const { count, error } = await client
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("persona_id", id);
  if (error) throw error;
  return count ?? 0;
}
