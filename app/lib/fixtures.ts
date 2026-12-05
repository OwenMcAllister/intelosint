import type {
  Actor,
  Persona,
  PgpKey,
  Profile,
  SearchResults,
} from "../types/api";
const created_at = "2026-03-14T16:42:00Z";
export const fixtureProfile: Profile & { avatar_url: null } = {
  id: "10000000-0000-4000-8000-000000000001",
  username: "fieldnotes",
  is_admin: true,
  created_at,
  avatar_url: null,
};
export const fixtureActor: Actor = {
  id: "20000000-0000-4000-8000-000000000001",
  name: "Fixture Group Alpha",
  aliases: Array.from({ length: 12 }, (_, i) => "Field alias " + (i + 1)),
  summary: null,
  motivation: "unknown",
  persona_count: 2,
  on_watchlist: false,
  created_at,
  updated_at: created_at,
};
export const fixturePersona: Persona = {
  id: "30000000-0000-4000-8000-000000000001",
  handle: "alias:North Observatory archive research account",
  platform: "Official-record alias",
  actor_id: fixtureActor.id,
  avatar_url: null,
  avatar_sha256: null,
  avatar_source_url: null,
  profile_url: null,
  notes: null,
  first_seen: null,
  last_seen: null,
  created_at,
  updated_at: created_at,
};
export const fixtureKey: PgpKey = {
  id: "40000000-0000-4000-8000-000000000001",
  fingerprint: "A413F758B691E053CA87FE78D02AF8320C5B914D",
  armored_key: null,
  created_at,
};
export const fixtureResults: SearchResults = {
  actors: [fixtureActor],
  personas: [fixturePersona],
  pgp_keys: [fixtureKey],
};
