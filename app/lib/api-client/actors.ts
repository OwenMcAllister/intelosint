import type {
  Motivation,
  Actor,
  Persona,
  Graph,
  ActorCreateInput,
  ActorUpdateInput,
} from "@/app/types/api";
import { fetcher, type Transport, queryString } from "./fetcher";
export function listActors(
  filters: {
    limit?: number;
    offset?: number;
    q?: string;
    motivation?: Motivation;
  } = {},
  send?: Transport,
) {
  return fetcher<Actor[]>(
    `/api/actors` + queryString(filters),
    "GET",
    undefined,
    send,
  );
}

export function createActor(body: ActorCreateInput, send?: Transport) {
  return fetcher<Actor>(`/api/actors`, "POST", body, send);
}

export function getActor(id: string, send?: Transport) {
  return fetcher<Actor & { personas: Persona[] }>(
    `/api/actors/${encodeURIComponent(id)}`,
    "GET",
    undefined,
    send,
  );
}

export function updateActor(
  id: string,
  body: ActorUpdateInput,
  send?: Transport,
) {
  return fetcher<Actor>(
    `/api/actors/${encodeURIComponent(id)}`,
    "PATCH",
    body,
    send,
  );
}

export function deleteActor(id: string, send?: Transport) {
  return fetcher<void>(
    `/api/actors/${encodeURIComponent(id)}`,
    "DELETE",
    undefined,
    send,
  );
}

export function getActorGraph(id: string, send?: Transport) {
  return fetcher<Graph>(
    `/api/actors/${encodeURIComponent(id)}/graph`,
    "GET",
    undefined,
    send,
  );
}
