import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/app/types/database";


import { readSupabaseSettings } from "./env";

// The Supabase client for code running in the browser ("use client"
// components). In this app that means the login, signup and logout UI only:
// everything else goes through /api, so the frontend uses the backend the
// assignment asks for.
//
// The session is stored in cookies (not localStorage), which is what lets the
// proxy and route handlers on the server see who is signed in.
//
// createBrowserClient returns the same client on every call in the browser,
// so calling this from several components is fine.

export function createClient(): SupabaseClient<Database> {
  const settings = readSupabaseSettings();

  return createBrowserClient<Database>(settings.url, settings.publishableKey);
}
