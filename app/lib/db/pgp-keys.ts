import "server-only";

import type { Persona, PersonaKey, PersonaKeyCreateInput, PgpKey, PgpKeyCreateInput, Uuid } from "@/types/api";
import type { Tables } from "@/app/types/database";

import { InvalidInputError, toDbError } from "./errors";
import { toPersonas } from "./personas";
import type { PersonaRow } from "./personas";
import { toRowRange } from "./shared";
import type { DbClient, Pagination } from "./shared";

// Backs /api/pgp-keys, /api/pgp-keys/:id, and
// /api/personas/:id/pgp-keys (attach / detach).

const KEY_COLUMNS = "id, fingerprint, armored_key, created_at";

const PERSONA_KEY_COLUMNS = "persona_id, pgp_key_id, proof, proof_url, created_at, pgp_keys(fingerprint)";

type KeyRow = Tables<"pgp_keys">;

interface EmbeddedFingerprint {
  fingerprint: string;
}

type PersonaKeyRow = Tables<"persona_pgp_keys"> & {
  pgp_keys: EmbeddedFingerprint;
};

function toKey(row: KeyRow): PgpKey {
  return {
    id: row.id,
    fingerprint: row.fingerprint,
    armored_key: row.armored_key,
    created_at: row.created_at,
  };
}

function toPersonaKey(row: PersonaKeyRow): PersonaKey {
  return {
    persona_id: row.persona_id,
    pgp_key_id: row.pgp_key_id,
    fingerprint: row.pgp_keys.fingerprint,
    proof: row.proof,
    proof_url: row.proof_url,
    created_at: row.created_at,
  };
}

// ---------------------------------------------------------------------------
// Fingerprints
// ---------------------------------------------------------------------------

const HEX_ONLY = /^[0-9A-F]+$/;

/** v4 fingerprints are 40 hex characters, v6 are 64. */
const VALID_FINGERPRINT_LENGTHS = [40, 64];

/**
 * Strips a leading "0x" and all whitespace, then uppercases. No length check,
 * so it also works on the 16-character long key id used in searches.
 */
function cleanFingerprint(raw: string): string {
  let cleaned = raw.trim();

  if (cleaned.toLowerCase().startsWith("0x")) {
    cleaned = cleaned.slice(2);
  }

  cleaned = cleaned.replace(/\s+/g, "");

  return cleaned.toUpperCase();
}

/**
 * Uppercase hex, no spaces. Users paste fingerprints in every format
 * ("9f3a 1b2c ...", "0x9F3A1B2C..."), so this runs before storing and before
 * searching, or the unique constraint and lookups won't line up.
 *
 * Returns null if the input isn't a v4 or v6 fingerprint; the route handler
 * turns that into a 400.
 */
export function normalizeFingerprint(raw: string): string | null {
  const cleaned = cleanFingerprint(raw);

  if (!HEX_ONLY.test(cleaned)) {
    return null;
  }

  if (!VALID_FINGERPRINT_LENGTHS.includes(cleaned.length)) {
    return null;
  }

  return cleaned;
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

export interface PgpKeyFilters extends Pagination {
  fingerprint?: string;
}

/**
 * GET /api/pgp-keys
 * A fingerprint filter may be the full fingerprint or any ending of it, such
 * as the 16-character long key id, so it is matched as a suffix.
 */
export async function listKeys(supabase: DbClient, filters: PgpKeyFilters): Promise<PgpKey[]> {
  let query = supabase.from("pgp_keys").select(KEY_COLUMNS);

  if (filters.fingerprint !== undefined) {
    const cleaned = cleanFingerprint(filters.fingerprint);

    if (cleaned.length > 0) {
      if (!HEX_ONLY.test(cleaned)) {
        // Nothing that isn't hex can match a fingerprint.
        return [];
      }

      query = query.ilike("fingerprint", `%${cleaned}`);
    }
  }

  const range = toRowRange(filters);
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .range(range.from, range.to);

  if (error) {
    throw toDbError(error);
  }

  return data.map(toKey);
}

/** GET /api/pgp-keys/:id — null when not found. */
export async function getKey(supabase: DbClient, id: Uuid): Promise<PgpKey | null> {
  const { data, error } = await supabase
    .from("pgp_keys")
    .select(KEY_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    return null;
  }

  return toKey(data);
}

/**
 * The `personas` list on GET /api/pgp-keys/:id: every persona using this key.
 * Returns an empty list for an unknown key; the route checks getKey first.
 */
export async function listPersonasForKey(supabase: DbClient, keyId: Uuid): Promise<Persona[]> {
  const { data, error } = await supabase
    .from("persona_pgp_keys")
    .select("personas(*)")
    .eq("pgp_key_id", keyId);

  if (error) {
    throw toDbError(error);
  }

  const personaRows: PersonaRow[] = data.map((row) => row.personas);

  return toPersonas(supabase, personaRows);
}

/**
 * POST /api/pgp-keys
 * Throws InvalidInputError for a malformed fingerprint and ConflictError if
 * the fingerprint already exists.
 */
export async function createKey(supabase: DbClient, input: PgpKeyCreateInput): Promise<PgpKey> {
  const fingerprint = normalizeFingerprint(input.fingerprint);

  if (fingerprint === null) {
    throw new InvalidInputError("Fingerprint must be 40 or 64 hex characters", null);
  }

  const { data, error } = await supabase
    .from("pgp_keys")
    .insert({
      fingerprint,
      armored_key: input.armored_key,
    })
    .select(KEY_COLUMNS)
    .single();

  if (error) {
    throw toDbError(error);
  }

  return toKey(data);
}

/** DELETE /api/pgp-keys/:id — false when not found. */
export async function deleteKey(supabase: DbClient, id: Uuid): Promise<boolean> {
  const { data, error } = await supabase
    .from("pgp_keys")
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  const wasDeleted = data !== null;

  return wasDeleted;
}

// ---------------------------------------------------------------------------
// Persona <-> key attachments
// ---------------------------------------------------------------------------

/** The `pgp_keys` list on GET /api/personas/:id. */
export async function listKeysForPersona(supabase: DbClient, personaId: Uuid): Promise<PersonaKey[]> {
  const { data, error } = await supabase
    .from("persona_pgp_keys")
    .select(PERSONA_KEY_COLUMNS)
    .eq("persona_id", personaId)
    .order("created_at");

  if (error) {
    throw toDbError(error);
  }

  return data.map(toPersonaKey);
}

/**
 * POST /api/personas/:id/pgp-keys
 * Throws ConflictError if already attached, InvalidReferenceError if the
 * persona or key doesn't exist.
 */
export async function attachKey(
  supabase: DbClient,
  personaId: Uuid,
  input: PersonaKeyCreateInput,
): Promise<PersonaKey> {
  const { data, error } = await supabase
    .from("persona_pgp_keys")
    .insert({
      persona_id: personaId,
      pgp_key_id: input.pgp_key_id,
      proof: input.proof,
      proof_url: input.proof_url,
    })
    .select(PERSONA_KEY_COLUMNS)
    .single();

  if (error) {
    throw toDbError(error);
  }

  return toPersonaKey(data);
}

/** DELETE /api/personas/:id/pgp-keys/:keyId — false when it wasn't attached. */
export async function detachKey(supabase: DbClient, personaId: Uuid, keyId: Uuid): Promise<boolean> {
  const { data, error } = await supabase
    .from("persona_pgp_keys")
    .delete()
    .eq("persona_id", personaId)
    .eq("pgp_key_id", keyId)
    .select("persona_id")
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  const wasDetached = data !== null;

  return wasDetached;
}