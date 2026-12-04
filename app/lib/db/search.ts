import "server-only";

import type { SearchResults } from "@/app/types/api";

import { listActors } from "./actors";
import { listPersonas } from "./personas";
import { listKeys } from "./pgp-keys";
import type { DbClient } from "./shared";

// Backs GET /api/search.

export const SEARCH_RESULTS_PER_KIND = 10;

export async function searchAll(supabase: DbClient, query: string): Promise<SearchResults> {
  const firstPage = { limit: SEARCH_RESULTS_PER_KIND, offset: 0 };

  const [actors, personas, pgpKeys] = await Promise.all([
    listActors(supabase, { ...firstPage, search: query }),
    listPersonas(supabase, { ...firstPage, search: query }),
    listKeys(supabase, { ...firstPage, fingerprint: query }),
  ]);

  return {
    actors,
    personas,
    pgp_keys: pgpKeys,
  };
}