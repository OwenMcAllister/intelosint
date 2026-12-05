import type { SearchResults } from "@/app/types/api";
import { fetcher, type Transport, queryString } from "./fetcher";
export function searchRecords(q: string, send?: Transport) {
  return fetcher<SearchResults>(
    `/api/search` + queryString({ q }),
    "GET",
    undefined,
    send,
  );
}
