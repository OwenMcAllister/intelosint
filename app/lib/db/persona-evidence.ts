import { type Client, read } from "./common";

export async function actorNames(client: Client, ids: (string | null)[]) {
  const keys = [...new Set(ids.filter((id): id is string => !!id))];
  const rows = keys.length
    ? read(await client.from("threat_actors").select("id,name").in("id", keys))
    : [];
  return new Map(rows.map((row) => [row.id, row]));
}

export async function relatedPersonas(client: Client, ids: string[]) {
  const rows = ids.length
    ? read(
        await client
          .from("personas")
          .select("id,platform,handle")
          .in("id", [...new Set(ids)]),
      )
    : [];
  return new Map(rows.map((row) => [row.id, row]));
}

export async function matchingPictures(
  client: Client,
  id: string,
  hash: string | null,
) {
  return hash
    ? read(
        await client
          .from("personas")
          .select("id,platform,handle")
          .eq("avatar_sha256", hash)
          .neq("id", id)
          .order("handle"),
      )
    : [];
}

export async function keyProofs(client: Client, id: string) {
  return read(
    await client
      .from("persona_pgp_keys")
      .select("proof,proof_url,personas(id,handle,platform)")
      .eq("pgp_key_id", id)
      .order("persona_id"),
  );
}
