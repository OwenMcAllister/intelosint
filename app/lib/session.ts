import { io } from "next/cache";
import { cache } from "react";
import { forbidden, redirect } from "next/navigation";
import type { Profile } from "../types/api";
import { createClient } from "./supabase/server";
import { getProfile } from "./db/profiles";

export const getCurrentProfile = cache(async (): Promise<Profile | null> => {
  await io();
  const client = await createClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error && error.name !== "AuthSessionMissingError") throw error;
  return user ? getProfile(client, user.id) : null;
});

export async function requireAdminPage(): Promise<Profile> {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  if (!profile.is_admin) forbidden();
  return profile;
}
