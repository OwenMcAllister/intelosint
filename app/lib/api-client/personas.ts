import type {
  Persona,
  PersonaKey,
  Link,
  PersonaCreateInput,
  PersonaUpdateInput,
} from "@/app/types/api";
import { fetcher, type Transport, queryString } from "./fetcher";
export function listPersonas(
  filters: {
    limit?: number;
    offset?: number;
    q?: string;
    actor_id?: string;
    platform?: string;
    unattributed?: boolean;
  } = {},
  send?: Transport,
) {
  return fetcher<Persona[]>(
    `/api/personas` + queryString(filters),
    "GET",
    undefined,
    send,
  );
}

export function createPersona(body: PersonaCreateInput, send?: Transport) {
  return fetcher<Persona>(`/api/personas`, "POST", body, send);
}

export function getPersona(id: string, send?: Transport) {
  return fetcher<Persona & { pgp_keys: PersonaKey[]; links: Link[] }>(
    `/api/personas/${encodeURIComponent(id)}`,
    "GET",
    undefined,
    send,
  );
}

export function updatePersona(
  id: string,
  body: PersonaUpdateInput,
  send?: Transport,
) {
  return fetcher<Persona>(
    `/api/personas/${encodeURIComponent(id)}`,
    "PATCH",
    body,
    send,
  );
}

export function deletePersona(id: string, send?: Transport) {
  return fetcher<void>(
    `/api/personas/${encodeURIComponent(id)}`,
    "DELETE",
    undefined,
    send,
  );
}

export function putPersonaAvatar(
  id: string,
  file: File,
  sourceUrl?: string | null,
  send?: Transport,
) {
  const form = new FormData();
  form.set("file", file);
  if (sourceUrl !== undefined) form.set("source_url", sourceUrl ?? "");
  return fetcher<Persona>(
    `/api/personas/${encodeURIComponent(id)}/avatar`,
    "PUT",
    form,
    send,
  );
}

export function deletePersonaAvatar(id: string, send?: Transport) {
  return fetcher<void>(
    `/api/personas/${encodeURIComponent(id)}/avatar`,
    "DELETE",
    undefined,
    send,
  );
}
