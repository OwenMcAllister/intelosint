"use client";
import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/app/types/database";
import { supabaseConfig } from "./config";

export function createClient() {
  return createBrowserClient<Database>(...supabaseConfig());
}
