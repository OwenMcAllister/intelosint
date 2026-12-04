import "server-only";

import type { Persona, PersonaCreateInput, PersonaUpdateInput, Uuid } from "@/types/api";
import type { Tables, TablesInsert, TablesUpdate } from "@/app/types/database";

import { removeAllAvatarsForPersona, signAvatarUrls } from "./avatars";
import { toDbError } from "./errors";
import { toRowRange } from "./shared";
import type { DbClient, Pagination } from "./shared";

// Backs GET/POST /api/personas and GET/PATCH/DELETE /api/personas/:id.
// The persona detail route also needs keys and links; it gets those by
// calling listKeysForPersona (pgp-keys.ts) and listLinks (links.ts) itself.

/** Every column of the table. Exported for graph.ts, which loads personas too. */
export const PERSONA_COLUMNS =
  "id, actor_id, platform, handle, profile_url, avatar_path, avatar_sha256, avatar_source_url, first_seen, last_seen, notes, created_at, updated_at";

export type PersonaRow = Tables<"personas">;

// ---------------------------------------------------------------------------
// Row -> API shape
// ---------------------------------------------------------------------------

/**
 * Maps a row plus the signed-URL map from signAvatarUrls into a Persona.
 *
 * Note the rename: the row has `avatar_path` (internal), the API exposes
 * `avatar_url` (signed, temporary). `avatar_path` never leaves the server.
 */
export function toPersona(row: PersonaRow, signedUrls: Map<string, string>): Persona {
  let avatarUrl: string | null = null;

  if (row.avatar_path !== null) {
    const signedUrl = signedUrls.get(row.avatar_path);
    avatarUrl = signedUrl === undefined ? null : signedUrl;
  }

  return {
    id: row.id,
    actor_id: row.actor_id,
    platform: row.platform,
    handle: row.handle,
    profile_url: row.profile_url,
    avatar_url: avatarUrl,
    avatar_sha256: row.avatar_sha256,
    avatar_source_url: row.avatar_source_url,
    first_seen: row.first_seen,
    last_seen: row.last_seen,
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** The avatar paths in a batch of rows, skipping personas with no picture. */
export function collectAvatarPaths(rows: PersonaRow[]): string[] {
  const paths: string[] = [];

  for (const row of rows) {
    if (row.avatar_path !== null) {
      paths.push(row.avatar_path);
    }
  }

  return paths;
}

/**
 * Signs the avatars for a batch of rows in one call and maps them all.
 * Every function that returns personas ends with this.
 */
export async function toPersonas(supabase: DbClient, rows: PersonaRow[]): Promise<Persona[]> {
  const paths = collectAvatarPaths(rows);
  const signedUrls = await signAvatarUrls(supabase, paths);

  return rows.map((row) => toPersona(row, signedUrls));
}

/** The single-row version of toPersonas, for get, create and update. */
async function toSinglePersona(supabase: DbClient, row: PersonaRow): Promise<Persona> {
  const paths = collectAvatarPaths([row]);
  const signedUrls = await signAvatarUrls(supabase, paths);

  return toPersona(row, signedUrls);
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export interface PersonaFilters extends Pagination {
  actorId?: Uuid;
  platform?: string;
  unattributedOnly?: boolean;
  search?: string;
}

/** GET /api/personas */
export async function listPersonas(supabase: DbClient, filters: PersonaFilters): Promise<Persona[]> {
  let query = supabase.from("personas").select(PERSONA_COLUMNS);

  if (filters.actorId !== undefined) {
    query = query.eq("actor_id", filters.actorId);
  }

  if (filters.platform !== undefined) {
    query = query.eq("platform", filters.platform);
  }

  if (filters.unattributedOnly === true) {
    // `.is` rather than `.eq`: in SQL, `actor_id = null` never matches.
    query = query.is("actor_id", null);
  }

  if (filters.search !== undefined) {
    const term = filters.search.trim();

    if (term.length > 0) {
      // .ilike() sends the value as its own query parameter, so unlike .or()
      // it can't inject extra filters. A `%` or `_` typed by the user still
      // acts as a wildcard, which is harmless here.
      query = query.ilike("handle", `%${term}%`);
    }
  }

  const range = toRowRange(filters);
  const { data, error } = await query
    .order("platform")
    .order("handle")
    .range(range.from, range.to);

  if (error) {
    throw toDbError(error);
  }

  return toPersonas(supabase, data);
}

/** GET /api/personas/:id — null when not found. */
export async function getPersona(supabase: DbClient, id: Uuid): Promise<Persona | null> {
  const { data, error } = await supabase
    .from("personas")
    .select(PERSONA_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    return null;
  }

  return toSinglePersona(supabase, data);
}

/**
 * POST /api/personas
 * Throws ConflictError for a duplicate (platform, handle) and
 * InvalidReferenceError for an actor_id that doesn't exist.
 *
 * The avatar columns aren't set here: pictures go through uploadAvatar.
 * Only `avatar_source_url` can be given up front.
 */
export async function createPersona(supabase: DbClient, input: PersonaCreateInput): Promise<Persona> {
  const values: TablesInsert<"personas"> = {
    platform: input.platform,
    handle: input.handle,
    actor_id: input.actor_id,
    profile_url: input.profile_url,
    avatar_source_url: input.avatar_source_url,
    first_seen: input.first_seen,
    last_seen: input.last_seen,
    notes: input.notes,
  };

  const { data, error } = await supabase
    .from("personas")
    .insert(values)
    .select(PERSONA_COLUMNS)
    .single();

  if (error) {
    throw toDbError(error);
  }

  return toSinglePersona(supabase, data);
}

/**
 * PATCH /api/personas/:id — null when not found.
 *
 * `actor_id: null` in the input unattributes the persona; `actor_id` left
 * out (undefined) leaves it alone. That difference survives automatically:
 * when the request body is serialized, undefined properties are dropped
 * but null ones are sent.
 */
export async function updatePersona(
  supabase: DbClient,
  id: Uuid,
  input: PersonaUpdateInput,
): Promise<Persona | null> {
  const values: TablesUpdate<"personas"> = {
    platform: input.platform,
    handle: input.handle,
    actor_id: input.actor_id,
    profile_url: input.profile_url,
    avatar_source_url: input.avatar_source_url,
    first_seen: input.first_seen,
    last_seen: input.last_seen,
    notes: input.notes,
  };

  const { data, error } = await supabase
    .from("personas")
    .update(values)
    .eq("id", id)
    .select(PERSONA_COLUMNS)
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    return null;
  }

  return toSinglePersona(supabase, data);
}

/**
 * DELETE /api/personas/:id — false when not found.
 *
 * The database cascades remove the persona's links, key attachments and
 * messages. Its avatar files live in Storage, not the database, so they are
 * removed separately once the row is gone.
 */
export async function deletePersona(supabase: DbClient, id: Uuid): Promise<boolean> {
  const { data, error } = await supabase
    .from("personas")
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    return false;
  }

  await removeAllAvatarsForPersona(supabase, id);

  return true;
}