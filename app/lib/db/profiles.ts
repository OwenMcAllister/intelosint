import "server-only";

import type { Profile, Uuid } from "@/app/types/api";
import type { Tables } from "@/app/types/database";

import { toDbError } from "./errors";
import type { DbClient } from "./shared";

// Backs GET /api/me and PATCH /api/me.
//
// The route handler already knows the caller's id (from requireUser), so it
// is passed in rather than looked up again here.

const PROFILE_COLUMNS = "id, username, is_admin, created_at";

type ProfileRow = Tables<"profiles">;

function toProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    username: row.username,
    is_admin: row.is_admin,
    created_at: row.created_at,
  };
}

export async function getProfile(supabase: DbClient, userId: Uuid): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    return null;
  }

  return toProfile(data);
}

export async function updateUsername(
  supabase: DbClient,
  userId: Uuid,
  username: string,
): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .update({ username })
    .eq("id", userId)
    .select(PROFILE_COLUMNS)
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    return null;
  }

  return toProfile(data);
}