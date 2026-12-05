import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/app/types/database";
import { ApiError } from "../api/errors";

export type Client = SupabaseClient<Database>;
export type Page = { limit?: number; offset?: number };
export function range({ limit = 25, offset = 0 }: Page): [number, number] {
  return [offset, offset + limit - 1];
}
export function read<
  R extends { data: unknown; error: { code: string } | null },
>({ data, error }: R): NonNullable<R["data"]> {
  if (error?.code === "54000")
    throw new ApiError(400, "validation_failed", "The indexed identity exceeds the database byte limit.",
      "message" in error && String(error.message).includes("persona") ? "handle" : "name");
  if (error?.code === "23505")
    throw new ApiError(409, "conflict", "A matching record already exists.");
  if (
    error?.code === "23503" ||
    error?.code === "PGRST116" ||
    (!error && data === null)
  )
    throw new ApiError(404, "not_found", "Record not found.");
  if (
    error?.code === "23514" &&
    "message" in error &&
    String(error.message).includes("personas_seen_order")
  )
    throw new ApiError(
      400,
      "validation_failed",
      "Last seen must be on or after First seen.",
      "last_seen",
    );
  if (error?.code.startsWith("22") || error?.code === "23514")
    throw new ApiError(400, "validation_failed", "Invalid field value.");
  if (error) throw error;
  return data as NonNullable<R["data"]>;
}
