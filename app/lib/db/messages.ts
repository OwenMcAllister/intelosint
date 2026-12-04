import "server-only";

import type { Message, MessageCreateInput, Uuid } from "@/types/api";
import type { Json, Tables, TablesInsert } from "@/app/types/database";

import { toDbError } from "./errors";
import { toRowRange } from "./shared";
import type { DbClient, Pagination } from "./shared";

// Backs GET/POST /api/personas/:id/messages and DELETE /api/messages/:id.
// First thing to cut if you're short on time.

const MESSAGE_COLUMNS =
  "id, persona_id, posted_at, url, excerpt, is_pgp_signed, signing_key_id, metadata, created_at";

type MessageRow = Tables<"messages">;

/** The column is `jsonb`, which could hold any JSON. The API promises an object. */
function toMetadataObject(value: Json): Record<string, unknown> {
  const isPlainObject = value !== null && typeof value === "object" && !Array.isArray(value);

  if (isPlainObject) {
    return value;
  }

  return {};
}

/**
 * The request body was parsed with JSON.parse, so its metadata is JSON
 * already; this only tells TypeScript so.
 */
function toJson(value: Record<string, unknown>): Json {
  return value as Json;
}

function toMessage(row: MessageRow): Message {
  return {
    id: row.id,
    persona_id: row.persona_id,
    posted_at: row.posted_at,
    url: row.url,
    excerpt: row.excerpt,
    is_pgp_signed: row.is_pgp_signed,
    signing_key_id: row.signing_key_id,
    metadata: toMetadataObject(row.metadata),
    created_at: row.created_at,
  };
}

export interface MessageFilters extends Pagination {
  signedOnly?: boolean;
}

/** GET /api/personas/:id/messages, newest first. */
export async function listMessages(
  supabase: DbClient,
  personaId: Uuid,
  filters: MessageFilters,
): Promise<Message[]> {
  let query = supabase.from("messages").select(MESSAGE_COLUMNS).eq("persona_id", personaId);

  if (filters.signedOnly === true) {
    query = query.eq("is_pgp_signed", true);
  }

  const range = toRowRange(filters);
  const { data, error } = await query
    .order("posted_at", { ascending: false })
    .range(range.from, range.to);

  if (error) {
    throw toDbError(error);
  }

  return data.map(toMessage);
}

/**
 * POST /api/personas/:id/messages
 * InvalidReferenceError if the persona or signing key doesn't exist;
 * ConstraintError if the excerpt is over 500 characters.
 */
export async function createMessage(
  supabase: DbClient,
  personaId: Uuid,
  input: MessageCreateInput,
): Promise<Message> {
  const values: TablesInsert<"messages"> = {
    persona_id: personaId,
    posted_at: input.posted_at,
    url: input.url,
    excerpt: input.excerpt,
    is_pgp_signed: input.is_pgp_signed,
    signing_key_id: input.signing_key_id,
  };

  if (input.metadata !== undefined) {
    values.metadata = toJson(input.metadata);
  }

  const { data, error } = await supabase
    .from("messages")
    .insert(values)
    .select(MESSAGE_COLUMNS)
    .single();

  if (error) {
    throw toDbError(error);
  }

  return toMessage(data);
}

/** DELETE /api/messages/:id — false when not found. */
export async function deleteMessage(supabase: DbClient, id: Uuid): Promise<boolean> {
  const { data, error } = await supabase
    .from("messages")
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