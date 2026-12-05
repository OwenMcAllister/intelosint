import type { PgpKeyCreateInput, PersonaKeyCreateInput } from "@/app/types/api";
import { type Client, type Page, range, read } from "./common";
import { signPersonas } from "./avatars";
import { attachmentFields } from "./personas";
import { normalizeFingerprint } from "../fingerprint";
export { normalizeFingerprint };
export async function listPgpKeys(
  client: Client,
  filters: Page & { fingerprint?: string } = {},
) {
  let query = client.from("pgp_keys").select();
  if (filters.fingerprint !== undefined) {
    const fp = normalizeFingerprint(filters.fingerprint);
    if (!/^(?:[A-F0-9]{16}|[A-F0-9]{40}|[A-F0-9]{64})$/.test(fp)) return [];
    query =
      fp.length === 16
        ? query.like("fingerprint", "%" + fp)
        : query.eq("fingerprint", fp);
  }
  return read(await query.order("fingerprint").range(...range(filters)));
}
export async function getPgpKey(client: Client, id: string) {
  const { persona_pgp_keys, ...key } = read(
    await client
      .from("pgp_keys")
      .select("*,persona_pgp_keys(personas(*))")
      .eq("id", id)
      .single(),
  );
  return {
    ...key,
    personas: await signPersonas(
      client,
      persona_pgp_keys.map((r) => r.personas),
    ),
  };
}
export async function createPgpKey(client: Client, input: PgpKeyCreateInput) {
  return read(
    await client
      .from("pgp_keys")
      .insert({
        ...input,
        fingerprint: normalizeFingerprint(input.fingerprint),
      })
      .select()
      .single(),
  );
}
export async function deletePgpKey(client: Client, id: string) {
  read(
    await client.from("pgp_keys").delete().eq("id", id).select("id").single(),
  );
}
export async function attachPgpKey(
  client: Client,
  id: string,
  input: PersonaKeyCreateInput,
) {
  const { pgp_keys, ...row } = read(
    await client
      .from("persona_pgp_keys")
      .insert({ ...input, persona_id: id })
      .select(attachmentFields)
      .single(),
  );
  return { ...row, fingerprint: pgp_keys.fingerprint };
}
export async function detachPgpKey(client: Client, id: string, keyId: string) {
  read(
    await client
      .from("persona_pgp_keys")
      .delete()
      .eq("persona_id", id)
      .eq("pgp_key_id", keyId)
      .select("persona_id")
      .single(),
  );
}

export async function keyUsage(client: Client, ids: string[]) {
  const rows = ids.length
    ? read(
        await client
          .from("pgp_keys")
          .select("id,persona_pgp_keys(count),messages(count)")
          .in("id", ids),
      )
    : [];
  return new Map(
    rows.map((row) => [
      row.id,
      {
        count: row.persona_pgp_keys[0].count,
        messageCount: row.messages[0].count,
      },
    ]),
  );
}
