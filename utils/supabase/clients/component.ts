import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseConfig } from "../config";

export function createSupabaseComponentClient() {
  const { url, key } = getSupabaseConfig();
  return createBrowserClient(url, key);
}
