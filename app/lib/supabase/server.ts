import "server-only";

import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import type { Database } from "@/app/types/database";

import { readSupabaseSettings } from "./env";

// The Supabase client for server code: route handlers, server components and
// server actions. It reads the caller's session from the request cookies, so
// every query runs as that user and RLS applies.
//
// Create a new one for every request; never store one in a module-level
// variable. A shared client would mix up sessions between users.

export async function createClient(): Promise<SupabaseClient<Database>> {
  const settings = readSupabaseSettings();
  const cookieStore = await cookies();

  return createServerClient<Database>(settings.url, settings.publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },

      setAll(cookiesToSet) {
        try {
          for (const cookie of cookiesToSet) {
            cookieStore.set(cookie.name, cookie.value, cookie.options);
          }
        } catch {
          // Server components can't write cookies, so this throws when
          // called from one. That's safe to ignore: the proxy refreshes the
          // session and writes the cookies on every request before any
          // server component runs.
        }
      },
    },
  });
}
