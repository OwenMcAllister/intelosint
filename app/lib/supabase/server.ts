import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "@/app/types/database";
import { supabaseConfig } from "./config";

export async function createClient() {
  const jar = await cookies();
  return createServerClient<Database>(...supabaseConfig(), {
    cookies: {
      getAll: () => jar.getAll(),
      setAll(values) {
        try {
          for (const { name, value, options } of values)
            jar.set(name, value, options);
        } catch (error) {
          // Server Components read cookies. The proxy persists their refresh.
          if (!(
            error instanceof Error &&
            error.message.includes("Cookies can only be modified")
          ))
            throw error;
        }
      },
    },
  });
}
