import { testOrigin } from "./ports";
import { execFileSync } from "node:child_process";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../app/types/database";

let config:
  | { API_URL: string; PUBLISHABLE_KEY: string; SERVICE_ROLE_KEY: string }
  | undefined;
function localConfig() {
  config ??= JSON.parse(
    execFileSync("npx", ["--no-install", "supabase", "status", "-o", "json"], {
      encoding: "utf8",
    }),
  );
  if (
    !config ||
    !["localhost", "127.0.0.1"].includes(new URL(config.API_URL).hostname)
  )
    throw new Error("Local stack required");
  return config;
}
export function localAuthAdmin() {
  const config = localConfig();
  return createClient<Database>(config.API_URL, config.SERVICE_ROLE_KEY);
}
export async function createTestUser(admin = false, origin = testOrigin) {
  const config = localConfig();
  const manager = localAuthAdmin();
  const jar = new Map<string, string>();
  const client = createServerClient<Database>(
    config.API_URL,
    config.PUBLISHABLE_KEY,
    {
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: (values) => {
          for (const { name, value } of values) jar.set(name, value);
        },
      },
    },
  );
  const username = "test-" + crypto.randomUUID();
  const email = username + "@example.test";
  const { data, error } = await client.auth.signUp({
    email,
    password: crypto.randomUUID(),
    options: { data: { username } },
  });
  if (error || !data.user) throw error ?? new Error("Test signup failed");
  const id = data.user.id;
  const cleanup = async () => {
    const bucket = manager.storage.from("profile-avatars");
    const listed = await bucket.list(id);
    if (listed.error) throw listed.error;
    if (listed.data.length) {
      const removed = await bucket.remove(
        listed.data.map((item) => id + "/" + item.name),
      );
      if (removed.error) throw removed.error;
    }
    const deleted = await manager.auth.admin.deleteUser(id);
    if (deleted.error) throw deleted.error;
  };
  if (admin) {
    const promotion = await manager
      .from("profiles")
      .update({ is_admin: true })
      .eq("id", id);
    if (promotion.error) {
      await cleanup();
      throw promotion.error;
    }
  }
  const authenticatedFetch = (path: string, init: RequestInit = {}) => {
    const url = new URL(path, origin);
    if (url.origin !== origin) throw new Error("Unexpected request origin");
    const headers = new Headers(init.headers);
    headers.set("Cookie", [...jar].map(([k, v]) => k + "=" + v).join("; "));
    return fetch(url, { ...init, headers, redirect: "manual" });
  };
  const storageState = () => ({
    cookies: [...jar].map(([name, value]) => ({
      name,
      value,
      domain: new URL(origin).hostname,
      path: "/",
      expires: -1,
      httpOnly: false,
      secure: false,
      sameSite: "Lax" as const,
    })),
    origins: [],
  });
  return {
    id,
    username,
    email,
    client,
    fetch: authenticatedFetch,
    cleanup,
    storageState,
  };
}
