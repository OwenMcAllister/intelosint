import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/app/types/database";

/**
 * The per-request Supabase client.
 *
 * Route handlers create it from the caller's cookies (lib/supabase/server.ts)
 * and pass it into every db function. Because the client carries the caller's
 * session, every query runs as that user and RLS decides what they can see or
 * change. Never create a service-role client here.
 */
export type DbClient = SupabaseClient<Database>;

export interface Pagination {
  limit: number;
  offset: number;
}

export interface RowRange {
  from: number;
  to: number;
}

/**
 * Converts limit/offset into the inclusive from/to pair that `.range()` expects.
 * Example: limit 50, offset 100 -> rows 100 through 149.
 */
export function toRowRange(pagination: Pagination): RowRange {
  const from = pagination.offset;
  const to = pagination.offset + pagination.limit - 1;

  return { from, to };
}

/**
 * Anything that is not a letter, a digit, a space or one of `_ . @ -`.
 * Commas, parentheses, quotes, braces and `*` all have meaning inside
 * PostgREST filter strings such as `.or("name.ilike.%term%,...")`.
 */
const UNSAFE_FILTER_CHARACTERS = /[^\p{L}\p{N} _.@-]/gu;

/**
 * Makes user input safe to splice into a PostgREST filter string.
 *
 * `.eq()`, `.ilike()` and friends escape their values for you, but `.or()`
 * takes one raw string. Without this, a search for `x,is_admin.eq.true`
 * would add a filter of the caller's choosing.
 */
export function toSafeSearchTerm(raw: string): string {
  const withoutSpecials = raw.replace(UNSAFE_FILTER_CHARACTERS, "");

  return withoutSpecials.trim();
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * True for a well-formed uuid. Check ids with this before splicing them into
 * a raw `.or()` filter string. Route handlers can use it too, to answer 404
 * for `/api/actors/not-a-uuid` instead of a database error.
 */
export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}