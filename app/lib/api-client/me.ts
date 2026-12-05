import type { Profile } from "@/app/types/api";
import { fetcher, type Transport } from "./fetcher";
export function getMe(send?: Transport) {
  return fetcher<Profile>("/api/me", "GET", undefined, send);
}
export function saveUsername(username: string, send?: Transport) {
  return fetcher<Profile>("/api/me", "PATCH", { username }, send);
}
export function uploadAvatar(file: File, send?: Transport) {
  const form = new FormData();
  form.set("file", file);
  return fetcher<Profile>("/api/me/avatar", "PUT", form, send);
}
export function removeAvatar(send?: Transport) {
  return fetcher<void>("/api/me/avatar", "DELETE", undefined, send);
}
