import { readAvatar } from "./avatar-image";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/app/types/database";
import type { Profile } from "@/app/types/api";
import { ApiError } from "../api/errors";

type Client = SupabaseClient<Database>;
const bucket = "profile-avatars";

export async function getProfile(client: Client, id: string): Promise<Profile> {
  const { data, error } = await client
    .from("profiles")
    .select("id,username,is_admin,created_at,avatar_path")
    .eq("id", id)
    .single();
  if (error) throw error;
  const { avatar_path, ...profile } = data;
  if (!avatar_path) return { ...profile, avatar_url: null };
  const signed = await client.storage
    .from(bucket)
    .createSignedUrl(avatar_path, 300);
  if (signed.error) throw signed.error;
  return { ...profile, avatar_url: signed.data.signedUrl };
}

export async function updateUsername(
  client: Client,
  id: string,
  username: string,
) {
  const { error } = await client
    .from("profiles")
    .update({ username })
    .eq("id", id);
  if (error?.code === "23505")
    throw new ApiError(409, "username_taken", "That username is taken.");
  if (error) throw error;
  return getProfile(client, id);
}

export async function usernameTaken(client: Client, username: string) {
  const { data, error } = await client.rpc("username_taken", {
    candidate: username,
  });
  if (error) throw error;
  return data;
}

// Serialize local requests, including same-content uploads to the same hash.
const avatarWrites = new Map<string, Promise<void>>();
export async function changeAvatar(
  client: Client,
  id: string,
  file: File | null,
) {
  const prior = avatarWrites.get(id);
  const write = Promise.resolve(prior)
    .catch(() => undefined)
    .then(() => replaceAvatar(client, id, file));
  avatarWrites.set(id, write);
  try {
    await write;
  } finally {
    if (avatarWrites.get(id) === write) avatarWrites.delete(id);
  }
}

async function replaceAvatar(client: Client, id: string, file: File | null) {
  const { data, error } = await client
    .from("profiles")
    .select("avatar_path")
    .eq("id", id)
    .single();
  if (error) throw error;
  let path: string | null = null;
  const storage = client.storage.from(bucket);
  // Snapshot before uploading so the sweep never discovers a later writer's new file.
  const previous: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const listed = await storage.list(id, {
      limit: 100,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (listed.error) throw listed.error;
    previous.push(...listed.data.map((object) => id + "/" + object.name));
    if (listed.data.length < 100) break;
  }
  if (file) {
    const { bytes, mime, extension } = await readAvatar(file);
    path =
      id +
      "/" +
      createHash("sha256").update(bytes).digest("hex") +
      "." +
      extension;
    const uploaded = await storage.upload(path, bytes, {
      contentType: mime,
      upsert: true,
    });
    if (uploaded.error) throw uploaded.error;
  }
  const query = client
    .from("profiles")
    .update({ avatar_path: path })
    .eq("id", id);
  const old = data.avatar_path;
  const saved = await (
    old === null ? query.is("avatar_path", null) : query.eq("avatar_path", old)
  )
    .select("id")
    .maybeSingle();
  if (saved.error) throw saved.error;
  if (!saved.data)
    throw new ApiError(
      409,
      "profile_changed",
      "Your picture changed during upload. Try again.",
    );
  const stale = previous.filter((object) => object !== path);
  if (stale.length) {
    const removed = await storage.remove(stale);
    if (removed.error) throw removed.error;
  }
}
