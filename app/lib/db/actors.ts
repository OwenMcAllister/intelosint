import "server-only";

import type { Actor, ActorCreateInput, ActorUpdateInput, Motivation, Uuid } from "@/app/types/api";
import type { Tables, TablesInsert, TablesUpdate } from "@/app/types/database";

import { toDbError } from "./errors";
import { toRowRange, toSafeSearchTerm } from "@/app/lib/db/shared";
import type { DbClient, Pagination } from "@/app/lib/db/shared";

export const ACTOR_COLUMNS =
  "id, name, aliases, summary, motivation, created_at, updated_at, personas(count), watchlist(user_id)";

interface PersonaCount {
  count: number;
}

interface WatchlistMarker {
  user_id: string;
}

export type ActorRow = Tables<"threat_actors"> & {
  personas: PersonaCount[];
  watchlist: WatchlistMarker[];
};

export function toActor(row: ActorRow): Actor {
  const countResult = row.personas[0];
  const personaCount = countResult === undefined ? 0 : countResult.count;
  const isOnWatchlist = row.watchlist.length > 0;

  return {
    id: row.id,
    name: row.name,
    aliases: row.aliases,
    summary: row.summary,
    motivation: row.motivation,
    persona_count: personaCount,
    on_watchlist: isOnWatchlist,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// Queries

export interface ActorFilters extends Pagination {
  search?: string;
  motivation?: Motivation;
}

// GET /api/actors
export async function listActors(supabase: DbClient, filters: ActorFilters): Promise<Actor[]> {
  let query = supabase.from("threat_actors").select(ACTOR_COLUMNS);

  if (filters.motivation !== undefined) {
    query = query.eq("motivation", filters.motivation);
  }

  if (filters.search !== undefined) {
    const term = toSafeSearchTerm(filters.search);

    if (term.length > 0) {
      const nameMatches = `name.ilike.%${term}%`;
      const aliasMatches = `aliases.cs.{"${term}"}`;
      query = query.or(`${nameMatches},${aliasMatches}`);
    }
  }

  const range = toRowRange(filters);
  const { data, error } = await query.order("name").range(range.from, range.to);

  if (error) {
    throw toDbError(error);
  }

  return data.map(toActor);
}

// GET /api/actors/:id 
export async function getActor(supabase: DbClient, id: Uuid): Promise<Actor | null> {
  const { data, error } = await supabase
    .from("threat_actors")
    .select(ACTOR_COLUMNS)
    .eq("id", id)
    .maybeSingle(); // .single() would error on zero rows; maybeSingle gives null

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    return null;
  }

  return toActor(data);
}

// POST /api/actors — throws ConflictError if the name is taken.
export async function createActor(supabase: DbClient, input: ActorCreateInput): Promise<Actor> {
  const values: TablesInsert<"threat_actors"> = {
    name: input.name,
    aliases: input.aliases,
    summary: input.summary,
    motivation: input.motivation,
  };

  const { data, error } = await supabase
    .from("threat_actors")
    .insert(values)
    .select(ACTOR_COLUMNS)
    .single();

  if (error) {
    throw toDbError(error);
  }

  return toActor(data);
}

// PATCH /api/actors/:id

export async function updateActor(
  supabase: DbClient,
  id: Uuid,
  input: ActorUpdateInput,
): Promise<Actor | null> {
  const values: TablesUpdate<"threat_actors"> = {
    name: input.name,
    aliases: input.aliases,
    summary: input.summary,
    motivation: input.motivation,
  };

  const { data, error } = await supabase
    .from("threat_actors")
    .update(values)
    .eq("id", id)
    .select(ACTOR_COLUMNS)
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    return null;
  }

  return toActor(data);
}

// DELETE /api/actors/:id

export async function deleteActor(supabase: DbClient, id: Uuid): Promise<boolean> {
  const { data, error } = await supabase
    .from("threat_actors")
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