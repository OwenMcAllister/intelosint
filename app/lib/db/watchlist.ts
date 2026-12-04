import "server-only";

import type { Uuid, WatchlistItem, WatchlistUpsertInput } from "@/types/api";

import { ACTOR_COLUMNS, toActor } from "./actors";
import { InvalidReferenceError, toDbError } from "./errors";
import type { DbClient } from "./shared";

// Backs GET /api/watchlist and PUT/DELETE /api/watchlist/:actorId.
//
// RLS limits every query here to the caller's own rows, so reads don't
// filter by user. Writes still take the user id, to be explicit about whose
// row is being created or removed.

/**
 * Each watchlist row with its actor embedded, using the same columns as
 * actors.ts so toActor can map it. `as const` keeps the string a literal so
 * supabase-js can still infer the row shape.
 */
const WATCHLIST_COLUMNS = `note, created_at, threat_actors(${ACTOR_COLUMNS})` as const;

/** GET /api/watchlist, most recently added first. */
export async function listWatchlist(supabase: DbClient): Promise<WatchlistItem[]> {
  const { data, error } = await supabase
    .from("watchlist")
    .select(WATCHLIST_COLUMNS)
    .order("created_at", { ascending: false });

  if (error) {
    throw toDbError(error);
  }

  return data.map((row) => {
    const item: WatchlistItem = {
      actor: toActor(row.threat_actors),
      note: row.note,
      created_at: row.created_at,
    };

    return item;
  });
}

/**
 * PUT /api/watchlist/:actorId — adds the actor, or updates the note if it's
 * already there. Returns null if the actor doesn't exist.
 *
 * Leaving `note` out keeps an existing note: undefined properties aren't
 * sent, and an upsert only overwrites the columns it is given.
 */
export async function upsertWatchlistItem(
  supabase: DbClient,
  userId: Uuid,
  actorId: Uuid,
  input: WatchlistUpsertInput,
): Promise<WatchlistItem | null> {
  const { data, error } = await supabase
    .from("watchlist")
    .upsert(
      {
        user_id: userId,
        actor_id: actorId,
        note: input.note,
      },
      { onConflict: "user_id,actor_id" },
    )
    .select(WATCHLIST_COLUMNS)
    .single();

  if (error) {
    const dbError = toDbError(error);

    if (dbError instanceof InvalidReferenceError) {
      return null;
    }

    throw dbError;
  }

  return {
    actor: toActor(data.threat_actors),
    note: data.note,
    created_at: data.created_at,
  };
}

/** DELETE /api/watchlist/:actorId — false when it wasn't on the list. */
export async function removeWatchlistItem(supabase: DbClient, userId: Uuid, actorId: Uuid): Promise<boolean> {
  const { data, error } = await supabase
    .from("watchlist")
    .delete()
    .eq("user_id", userId)
    .eq("actor_id", actorId)
    .select("actor_id")
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  const wasRemoved = data !== null;

  return wasRemoved;
}