import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseConfig } from "@/utils/supabase/config";

export function createSupabaseComponentClient() {
  const { url, key } = getSupabaseConfig();
  return createBrowserClient(url, key);
}
