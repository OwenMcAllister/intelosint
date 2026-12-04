import "server-only";

import type { Uuid } from "@/types/api";

import { InvalidInputError, toDbError, toStorageError } from "./errors";
import type { DbClient } from "./shared";

// Everything that touches the `persona-avatars` Storage bucket.
// Backs PUT and DELETE /api/personas/:id/avatar, and is used by personas.ts
// and graph.ts to turn stored paths into signed URLs.

export const AVATAR_BUCKET = "persona-avatars";

/** How long a signed avatar URL stays valid, in seconds. */
export const AVATAR_URL_LIFETIME_SECONDS = 60 * 60;

export const MAX_AVATAR_BYTES = 4 * 1024 * 1024;

/** Allowed MIME types and the file extension each one is stored with. */
const EXTENSION_BY_MIME_TYPE = new Map<string, string>([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);

export const ALLOWED_AVATAR_TYPES = Array.from(EXTENSION_BY_MIME_TYPE.keys());

// ---------------------------------------------------------------------------
// Signed URLs
// ---------------------------------------------------------------------------

/**
 * Signs many paths in one round trip and returns a map from path to URL.
 *
 * Callers collect every non-null `avatar_path` from their rows, call this
 * once, then look each row's URL up in the map. A path that can't be signed
 * (e.g. its file was deleted by hand) is left out of the map, so that persona
 * shows no picture instead of failing the whole request.
 */
export async function signAvatarUrls(supabase: DbClient, paths: string[]): Promise<Map<string, string>> {
  const urlsByPath = new Map<string, string>();

  const uniquePaths = Array.from(new Set(paths));

  if (uniquePaths.length === 0) {
    return urlsByPath;
  }

  const { data, error } = await supabase.storage
    .from(AVATAR_BUCKET)
    .createSignedUrls(uniquePaths, AVATAR_URL_LIFETIME_SECONDS);

  if (error) {
    throw toStorageError(error);
  }

  for (const entry of data) {
    if (entry.error !== null) {
      continue;
    }

    if (entry.path === null || entry.signedUrl === null) {
      continue;
    }

    urlsByPath.set(entry.path, entry.signedUrl);
  }

  return urlsByPath;
}

// ---------------------------------------------------------------------------
// Upload and delete
// ---------------------------------------------------------------------------

/** SHA-256 of the file as lowercase hex. Used for the object path and `avatar_sha256`. */
export async function hashFile(file: File): Promise<string> {
  const contents = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", contents);
  const bytes = Array.from(new Uint8Array(digest));
  const hexPairs = bytes.map((byte) => byte.toString(16).padStart(2, "0"));

  return hexPairs.join("");
}

export interface AvatarUploadResult {
  path: string;
  sha256: string;
}

/** Reads a persona's current avatar path. Undefined means the persona doesn't exist. */
async function readAvatarPath(supabase: DbClient, personaId: Uuid): Promise<string | null | undefined> {
  const { data, error } = await supabase
    .from("personas")
    .select("avatar_path")
    .eq("id", personaId)
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    return undefined;
  }

  return data.avatar_path;
}

/**
 * Deletes objects from the bucket without failing the request. Used for
 * clean-up after the database is already correct: an orphaned file is
 * harmless, but an error here would make a successful change look failed.
 */
async function removeObjectsQuietly(supabase: DbClient, paths: string[]): Promise<void> {
  if (paths.length === 0) {
    return;
  }

  const { error } = await supabase.storage.from(AVATAR_BUCKET).remove(paths);

  if (error) {
    console.error(`Could not remove avatar objects ${paths.join(", ")}: ${error.message}`);
  }
}

/**
 * Uploads a new picture for a persona and points the persona row at it.
 * Returns null if the persona doesn't exist. After this succeeds the route
 * handler calls getPersona to return the updated persona with a fresh URL.
 *
 * Order matters, so a failure never leaves the row pointing at nothing:
 * upload the new file, update the row, and only then remove the old file.
 *
 * The route handler should check type and size first; the checks here and
 * the bucket's own limits are backups.
 */
export async function uploadAvatar(
  supabase: DbClient,
  personaId: Uuid,
  file: File,
  sourceUrl: string | null,
): Promise<AvatarUploadResult | null> {
  const extension = EXTENSION_BY_MIME_TYPE.get(file.type);

  if (extension === undefined) {
    throw new InvalidInputError(`Unsupported image type: ${file.type}`, null);
  }

  if (file.size > MAX_AVATAR_BYTES) {
    throw new InvalidInputError("Image is larger than 4 MB", null);
  }

  const previousPath = await readAvatarPath(supabase, personaId);

  if (previousPath === undefined) {
    return null;
  }

  const sha256 = await hashFile(file);
  const path = `${personaId}/${sha256}.${extension}`;

  const upload = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: true });

  if (upload.error) {
    throw toStorageError(upload.error);
  }

  const { data, error } = await supabase
    .from("personas")
    .update({
      avatar_path: path,
      avatar_sha256: sha256,
      avatar_source_url: sourceUrl,
    })
    .eq("id", personaId)
    .select("id")
    .maybeSingle();

  const rowWasUpdated = error === null && data !== null;
  const newFileIsUnused = !rowWasUpdated && path !== previousPath;

  if (newFileIsUnused) {
    await removeObjectsQuietly(supabase, [path]);
  }

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    // The persona was deleted between our read and our update.
    return null;
  }

  const oldFileIsUnused = previousPath !== null && previousPath !== path;

  if (oldFileIsUnused) {
    await removeObjectsQuietly(supabase, [previousPath]);
  }

  return { path, sha256 };
}

/**
 * Deletes a persona's picture and clears the three avatar columns.
 * Returns false if the persona doesn't exist or had no picture.
 *
 * The row is cleared first and the file removed second, for the same reason
 * as in uploadAvatar.
 */
export async function removeAvatar(supabase: DbClient, personaId: Uuid): Promise<boolean> {
  const previousPath = await readAvatarPath(supabase, personaId);

  if (previousPath === undefined || previousPath === null) {
    return false;
  }

  const { data, error } = await supabase
    .from("personas")
    .update({
      avatar_path: null,
      avatar_sha256: null,
      avatar_source_url: null,
    })
    .eq("id", personaId)
    .select("id")
    .maybeSingle();

  if (error) {
    throw toDbError(error);
  }

  if (data === null) {
    return false;
  }

  await removeObjectsQuietly(supabase, [previousPath]);

  return true;
}

/**
 * Removes every object under `${personaId}/`. deletePersona calls this,
 * because deleting the row does not delete its files.
 */
export async function removeAllAvatarsForPersona(supabase: DbClient, personaId: Uuid): Promise<void> {
  const { data, error } = await supabase.storage.from(AVATAR_BUCKET).list(personaId);

  if (error) {
    console.error(`Could not list avatar objects for persona ${personaId}: ${error.message}`);
    return;
  }

  const paths = data.map((object) => `${personaId}/${object.name}`);

  await removeObjectsQuietly(supabase, paths);
}