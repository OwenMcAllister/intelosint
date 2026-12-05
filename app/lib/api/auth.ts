import { createClient } from "../supabase/server";
import { ApiError } from "./errors";
import { getProfile } from "../db/profiles";

export async function requireUser() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) throw new ApiError(401, "unauthorized", "Sign in to continue.");
  return { client, user };
}
export async function requireAdmin() {
  const context = await requireUser();
  if (!(await getProfile(context.client, context.user.id)).is_admin)
    throw new ApiError(403, "forbidden", "Administrator access required.");
  return context;
}
