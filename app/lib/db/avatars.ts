import { readAvatar } from "./avatar-image";
import { createHash } from "node:crypto";
import type { Persona } from "@/app/types/api";
import type { Tables } from "@/app/types/database";
import { ApiError } from "../api/errors";
import { type Client, read } from "./common";

const bucket = "persona-avatars";
export async function signPersonas(
  client: Client,
  rows: Tables<"personas">[],
): Promise<Persona[]> {
  const paths = [
    ...new Set(rows.flatMap((r) => (r.avatar_path ? [r.avatar_path] : []))),
  ];
  const urls = new Map<string, string>();
  if (paths.length) {
    const signed = await client.storage
      .from(bucket)
      .createSignedUrls(paths, 300);
    if (signed.error) throw signed.error;
    for (const entry of signed.data)
      if (entry.path && entry.signedUrl) urls.set(entry.path, entry.signedUrl);
  }
  return rows.map(({ avatar_path, ...r }) => ({
    ...r,
    updated_at: r.updated_at ?? r.created_at,
    avatar_url: urls.get(avatar_path ?? "") ?? null,
  }));
}
const avatarWrites = new Map<string, Promise<Persona>>();
export async function changePersonaAvatar(
  client: Client,
  id: string,
  file: File | null,
  source?: string | null,
) {
  const write = Promise.resolve(avatarWrites.get(id))
    .catch(() => undefined)
    .then(() => replaceAvatar(client, id, file, source));
  avatarWrites.set(id, write);
  try {
    return await write;
  } finally {
    if (avatarWrites.get(id) === write) avatarWrites.delete(id);
  }
}

async function replaceAvatar(
  client: Client,
  id: string,
  file: File | null,
  source?: string | null,
) {
  const { avatar_path: old } = read(
    await client.from("personas").select("avatar_path").eq("id", id).single(),
  );
  const storage = client.storage.from(bucket);
  // Sweep objects left by interrupted changes on the next successful write.
  const previous = new Set<string>(old ? [old] : []);
  for (let offset = 0; ; offset += 100) {
    const listed = await storage.list(id, {
      offset,
      limit: 100,
      sortBy: { column: "name", order: "asc" },
    });
    if (listed.error) throw listed.error;
    for (const entry of listed.data) previous.add(id + "/" + entry.name);
    if (listed.data.length < 100) break;
  }
  let path = null,
    hash = null;
  if (file) {
    const { bytes, mime, extension } = await readAvatar(file);
    hash = createHash("sha256").update(bytes).digest("hex");
    path = id + "/" + hash + "." + extension;
    const uploaded = await storage.upload(path, bytes, {
      contentType: mime,
      upsert: true,
    });
    if (uploaded.error) throw uploaded.error;
  }
  const edit = client
    .from("personas")
    .update({
      avatar_path: path,
      avatar_sha256: hash,
      ...(!file || source !== undefined ? {avatar_source_url: source ?? null} : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  const saved = await (
    old ? edit.eq("avatar_path", old) : edit.is("avatar_path", null)
  )
    .select()
    .maybeSingle();
  if (!saved.error && !saved.data)
    throw new ApiError(409, "conflict", "Picture changed concurrently.");
  const row = read(saved);
  if (path) previous.delete(path);
  if (previous.size) {
    const removed = await storage.remove([...previous]);
    if (removed.error) throw removed.error;
  }
  return (await signPersonas(client, [row]))[0];
}
