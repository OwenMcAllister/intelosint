import type {
  LinkType,
  Link,
  LinkCreateInput,
  LinkUpdateInput,
} from "@/app/types/api";
import { fetcher, type Transport, queryString } from "./fetcher";
export function listLinks(
  filters: {
    limit?: number;
    offset?: number;
    persona_id?: string;
    link_type?: LinkType;
  } = {},
  send?: Transport,
) {
  return fetcher<Link[]>(
    `/api/links` + queryString(filters),
    "GET",
    undefined,
    send,
  );
}

export function createLink(body: LinkCreateInput, send?: Transport) {
  return fetcher<Link>(`/api/links`, "POST", body, send);
}

export function updateLink(
  id: string,
  body: LinkUpdateInput,
  send?: Transport,
) {
  return fetcher<Link>(
    `/api/links/${encodeURIComponent(id)}`,
    "PATCH",
    body,
    send,
  );
}

export function deleteLink(id: string, send?: Transport) {
  return fetcher<void>(
    `/api/links/${encodeURIComponent(id)}`,
    "DELETE",
    undefined,
    send,
  );
}
