"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "../supabase/server";
import { usernameTaken } from "../db/profiles";
import { usernameSchema } from "../api/validate";
import { safeNext } from "./next";

type Credentials = { email: string; password: string; next: string };
export type AuthResult =
  | { ok: true; needsEmailConfirmation?: boolean }
  | { ok: false; message: string; field?: "username" | "email" | "password" };

const credentials = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
});
function invalid(error: z.ZodError): AuthResult {
  const { path, message } = error.issues[0];
  const field = path[0];
  return {
    ok: false,
    message,
    field:
      field === "email" || field === "password" || field === "username"
        ? field
        : undefined,
  };
}
const duplicate: AuthResult = {
  ok: false,
  field: "username",
  message: "That username is taken.",
};

export async function signIn(input: Credentials): Promise<AuthResult> {
  const parsed = credentials.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await (
    await createClient()
  ).auth.signInWithPassword(parsed.data);
  if (!error) return { ok: true };
  if (error.code === "invalid_credentials")
    return {
      ok: false,
      field: "password",
      message: "The email or password is incorrect.",
    };
  if (error.code === "email_not_confirmed")
    return {
      ok: false,
      field: "email",
      message: "Confirm your email before signing in.",
    };
  return { ok: false, message: "Unable to sign in. Please try again." };
}
export async function signUp(
  input: Credentials & { username: string },
): Promise<AuthResult> {
  const parsed = credentials
    .extend({
      username: usernameSchema,
      password: z.string().min(8, "Use at least eight characters."),
    })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { email, password, username } = parsed.data;
  const client = await createClient();
  if (await usernameTaken(client, username)) return duplicate;
  const callback = new URL(
    "/auth/callback",
    process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000",
  );
  const next = safeNext(input.next);
  if (next !== "/") callback.searchParams.set("next", next);
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      data: { username, require_exact_username: true },
      emailRedirectTo: callback.href,
    },
  });
  if (error) {
    if (await usernameTaken(client, username)) return duplicate;
    if (error.code === "user_already_exists")
      return {
        ok: false,
        field: "email",
        message: "This email is already registered.",
      };
    return {
      ok: false,
      message: "Unable to create the account. Please try again.",
    };
  }
  return data.session
    ? { ok: true }
    : { ok: true, needsEmailConfirmation: true };
}
export async function signOut(): Promise<void> {
  const { error } = await (
    await createClient()
  ).auth.signOut({ scope: "local" });
  if (error) throw new Error("Could not sign out.");
  redirect("/login");
}

export async function changePassword(
  current: string,
  password: string,
): Promise<AuthResult> {
  if (typeof password !== "string" || password.length < 8)
    return { ok: false, message: "Use at least eight characters." };
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user?.email)
    return { ok: false, message: "Sign in again to change your password." };
  const verified = await client.auth.signInWithPassword({
    email: user.email,
    password: current,
  });
  if (verified.error)
    return { ok: false, message: "Could not verify your current password." };
  const { error } = await client.auth.updateUser({
    password,
    current_password: current,
  });
  return error ? { ok: false, message: error.message } : { ok: true };
}
