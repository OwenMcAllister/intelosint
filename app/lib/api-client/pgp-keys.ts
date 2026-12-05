import type {
  Persona,
  PgpKey,
  PersonaKey,
  PgpKeyCreateInput,
  PersonaKeyCreateInput,
} from "@/app/types/api";
import { fetcher, type Transport, queryString } from "./fetcher";
export function listPgpKeys(
  filters: { limit?: number; offset?: number; fingerprint?: string } = {},
  send?: Transport,
) {
  return fetcher<PgpKey[]>(
    `/api/pgp-keys` + queryString(filters),
    "GET",
    undefined,
    send,
  );
}

export function createPgpKey(body: PgpKeyCreateInput, send?: Transport) {
  return fetcher<PgpKey>(`/api/pgp-keys`, "POST", body, send);
}

export function getPgpKey(id: string, send?: Transport) {
  return fetcher<PgpKey & { personas: Persona[] }>(
    `/api/pgp-keys/${encodeURIComponent(id)}`,
    "GET",
    undefined,
    send,
  );
}

export function deletePgpKey(id: string, send?: Transport) {
  return fetcher<void>(
    `/api/pgp-keys/${encodeURIComponent(id)}`,
    "DELETE",
    undefined,
    send,
  );
}

export function attachPgpKey(
  id: string,
  body: PersonaKeyCreateInput,
  send?: Transport,
) {
  return fetcher<PersonaKey>(
    `/api/personas/${encodeURIComponent(id)}/pgp-keys`,
    "POST",
    body,
    send,
  );
}

export function detachPgpKey(id: string, keyId: string, send?: Transport) {
  return fetcher<void>(
    `/api/personas/${encodeURIComponent(id)}/pgp-keys/${encodeURIComponent(keyId)}`,
    "DELETE",
    undefined,
    send,
  );
}

export function updatePgpKey(
  id: string,
  body: { armored_key: string | null; expected_armored_key?: string | null },
  send?: Transport,
) {
  return fetcher<PgpKey>(
    `/api/pgp-keys/${encodeURIComponent(id)}`,
    "PATCH",
    body,
    send,
  );
}
