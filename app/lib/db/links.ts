import "server-only";

import type { Link, LinkCreateInput, LinkType, LinkUpdateInput, Uuid } from "@/types/api";
import type { Tables, TablesUpdate } from "@/app/types/database";

import { InvalidInputError, toDbError } from "./errors";
import { isUuid } from "./shared";
import type { DbClient } from "./shared";

// Backs /api/links and /api/links/:id.

const LINK_COLUMNS = "id, source_persona_id, target_persona_id, link_type, rationale, evidence_url, created_at";

type LinkRow = Tables<"persona_links">;

function toLink(row: LinkRow): Link {
  return {
    id: row.id,
    source_persona_id: row.source_persona_id,
    target_persona_id: row.target_persona_id,
    link_type: row.link_type,
    rationale: row.rationale,
    evidence_url: row.evidence_url,
    created_at: row.created_at,
  };
}

export interface PersonaPair {
  sourcePersonaId: Uuid;
  targetPersonaId: Uuid;
}

/**
 * The table stores each pair once, smaller id first, enforced by
 * `check (source_persona_id < target_persona_id)`. Sorting here lets callers
 * pass the two ids in any order.
 *
 * Plain string comparison orders lowercase uuids the same way Postgres
 * compares them. Two equal ids are returned as-is; the check constraint then
 * rejects them with a ConstraintError.
 */
export function orderPersonaPair(personaAId: Uuid, personaBId: Uuid): PersonaPair {
  const first = personaAId.toLowerCase();
  const second = personaBId.toLowerCase();

  if (first <= second) {
    return { sourcePersonaId: first, targetPersonaId: second };
  }

  return { sourcePersonaId: second, targetPersonaId: first };
}

export interface LinkFilters {
  personaId?: Uuid;
  linkType?: LinkType;
}

/** GET /api/links, and the `links` list on GET /api/personas/:id. */
export async function listLinks(supabase: DbClient, filters: LinkFilters): Promise<Link[]> {
  let query = supabase.from("persona_links").select(LINK_COLUMNS);

  if (filters.personaId !== undefined) {
    // A persona can be on either side of a link. This is a raw .or() string,
    // so the id must be checked before it goes in.
    if (!isUuid(filters.personaId)) {
      throw new InvalidInputError("persona_id must be a uuid", null);
    }

    const personaId = filters.personaId;
    query = query.or(`source_persona_id.eq.${personaId},target_persona_id.eq.${personaId}`);
  }

  if (filters.linkType !== undefined) {
    query = query.eq("link_type", filters.linkType);
  }

  const { data, error } = await query.order("created_at", { ascending: false });

  if (error) {
    throw toDbError(error);
  }

  return data.map(toLink);
}

/**
 * POST /api/links
 * - Same persona twice: the check constraint fails -> ConstraintError (400).
 * - Duplicate (pair, link_type): ConflictError (409).
 * - Unknown persona id: InvalidReferenceError.
 */
export async function createLink(supabase: DbClient, input: LinkCreateInput): Promise<Link> {
  const pair = orderPersonaPair(input.persona_a_id, input.persona_b_id);

  const { data, error } = await supabase
    .from("persona_links")
    .insert({
      source_persona_id: pair.sourcePersonaId,
      target_persona_id: pair.targetPersonaId,
      link_type: input.link_type,
      rationale: input.rationale,
      evidence_url: input.evidence_url,
    })
    .select(LINK_COLUMNS)
    .single();

  if (error) {
    throw toDbError(error);
  }

  return toLink(data);
}

/** PATCH /api/links/:id — null when not found. The two personas can't be changed. */
export async function updateLink(supabase: DbClient, id: Uuid, input: LinkUpdateInput): Promise<Link | null> {
  const values: TablesUpdate<"persona_links"> = {
    link_type: input.link_type,
    rationale: input.rationale,
    evidence_url: input.evidence_url,
  };

  const { data, error } = await supabase
    .from("persona_links")
    .update(values)
    .eq("id", id)
    .select(LINK_COLUMNS)
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    return null;
  }

  return toLink(data);
}

/** DELETE /api/links/:id — false when not found. */
export async function deleteLink(supabase: DbClient, id: Uuid): Promise<boolean> {
  const { data, error } = await supabase
    .from("persona_links")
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