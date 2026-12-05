import { watch } from "@/app/lib/dataset-input";
import type { WatchlistItem, WatchlistUpsertInput } from "@/app/types/api";
import { fetcher, type Transport, queryString } from "./fetcher";
export function listWatchlist(
  filters: { limit?: number; offset?: number } = {},
  send?: Transport,
) {
  return fetcher<WatchlistItem[]>(
    `/api/watchlist` + queryString(filters),
    "GET",
    undefined,
    send,
  );
}

export function upsertWatchlist(
  actorId: string,
  body: WatchlistUpsertInput,
  send?: Transport,
) {
  const { only_if_exists, ...fields } = body;
  return fetcher<WatchlistItem>(
    `/api/watchlist/${encodeURIComponent(actorId)}`,
    "PUT",
    { ...watch.parse(fields), only_if_exists },
    send,
  );
}

export function deleteWatchlist(actorId: string, send?: Transport) {
  return fetcher<void>(
    `/api/watchlist/${encodeURIComponent(actorId)}`,
    "DELETE",
    undefined,
    send,
  );
}
