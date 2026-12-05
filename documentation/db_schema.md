# Intelosint DB Schema

Supabase Postgres, Auth and Storage. Admins curate one shared dataset of threat actors, their online personas, the PGP keys those personas use and links between personas. Every signed in user can read and search all of it, and keeps a private watchlist of actors to follow.
## Diagram

![db diagram](db_schema.png)

## Enums

| Enum | Values |
| --- | --- |
| `actor_motivation` | `financial`, `espionage`, `hacktivism`, `other`, `unknown` |
| `link_type` | `shared_pgp_key`, `signed_message`, `profile_cross_link`, `shared_onion_service`, `other` |
| `key_proof` | `posted_on_profile`, `signed_message`, `keyserver_only` |

## Tables

### profiles

One row per user, created by a trigger when someone signs up.

| Column | Type | Constraints and foreign keys |
| --- | --- | --- |
| `id` | uuid | PK; FK → `auth.users.id`, on delete cascade |
| `username` | text | not null, unique |
| `avatar_path` | text | nullable path in the private `profile-avatars` bucket |
| `is_admin` | boolean | not null, default false, set in the Supabase dashboard |
| `created_at` | timestamptz | |

### threat_actors

| Column | Type | Constraints and foreign keys |
| --- | --- | --- |
| `id` | uuid | PK |
| `name` | text | not null, unique |
| `aliases` | text[] | not null, no database default (the API supplies an empty array) |
| `summary` | text | |
| `motivation` | actor_motivation | not null, default `unknown` |
| `created_at`, `updated_at` | timestamptz | |

### personas

One account on one platform.

| Column | Type | Constraints and foreign keys |
| --- | --- | --- |
| `id` | uuid | PK |
| `actor_id` | uuid | nullable. FK → `threat_actors.id`, on delete set null |
| `platform` | text | not null, e.g. `Telegram`, `XSS forum`, `GitHub` |
| `handle` | text | not null. unique (`platform`, `handle`) |
| `profile_url` | text | |
| `avatar_path` | text | object path in the `persona-avatars` bucket, e.g. `{persona_id}/{sha256}.webp`. null if no picture |
| `avatar_sha256` | text | SHA-256 of the image, computed on upload. spots the same picture reused across platforms |
| `avatar_source_url` | text | where the picture was originally found |
| `first_seen`, `last_seen` | date | |
| `notes` | text | |
| `created_at`, `updated_at` | timestamptz | |

### pgp_keys

| Column | Type | Constraints and foreign keys |
| --- | --- | --- |
| `id` | uuid | PK |
| `fingerprint` | text | not null, unique; uppercase hex, spaces stripped |
| `armored_key` | text | ASCII-armored public key, optional |
| `created_at` | timestamptz | |

### persona_pgp_keys (join: personas ↔ pgp_keys)

| Column | Type | Constraints and foreign keys |
| --- | --- | --- |
| `persona_id` | uuid | PK (composite). FK → `personas.id`, on delete cascade |
| `pgp_key_id` | uuid | PK (composite). FK → `pgp_keys.id`, on delete cascade |
| `proof` | key_proof | not null. how the persona showed it controls the key |
| `proof_url` | text | where the proof was seen |
| `created_at` | timestamptz | |

### persona_links (join: personas ↔ personas)

| Column | Type | Constraints and foreign keys |
| --- | --- | --- |
| `id` | uuid | PK |
| `source_persona_id` | uuid | nullable in SQL, required by the API. FK → `personas.id`, on delete cascade |
| `target_persona_id` | uuid | nullable in SQL, required by the API. FK → `personas.id`, on delete cascade |
| `link_type` | link_type | not null |
| `rationale` | text | not null |
| `evidence_url` | text | e.g. an archived snapshot of the cross-link |
| `created_at` | timestamptz | |


### messages

Metadata about a post or message, not an archive of its full text.

| Column | Type | Constraints and foreign keys |
| --- | --- | --- |
| `id` | uuid | PK |
| `persona_id` | uuid | not null. FK → `personas.id`, on delete cascade |
| `posted_at` | timestamptz | not null |
| `url` | text | |
| `excerpt` | text | `check (char_length(excerpt) <= 500)` |
| `is_pgp_signed` | boolean | not null, default false |
| `signing_key_id` | uuid | nullable. FK → `pgp_keys.id`, on delete set null |
| `metadata` | jsonb | not null, default `'{}'`. e.g. client, language, reply_to |
| `created_at` | timestamptz | |

### watchlist (join: profiles ↔ threat_actors)

Actors a user follows. This is the only table where each row belongs to one user.

| Column | Type | Constraints and foreign keys |
| --- | --- | --- |
| `user_id` | uuid | PK (composite). FK → `profiles.id`, on delete cascade |
| `actor_id` | uuid | PK (composite). FK → `threat_actors.id`, on delete cascade |
| `note` | text | private to the user |
| `created_at` | timestamptz | |

## Relationships

### Many-to-one

- `personas.actor_id` → `threat_actors`: an actor has many personas. A null `actor_id` means the persona is unattributed.
- `messages.persona_id` → `personas`: a persona has many messages.
- `messages.signing_key_id` → `pgp_keys`: a key signs many messages.

### Many-to-many

| Join table | Connects | What it means |
| --- | --- | --- |
| `persona_pgp_keys` | personas ↔ pgp_keys | A persona can use several keys, and a key reused across personas is the strongest attribution signal |
| `persona_links` | personas ↔ personas | A self-referential join carrying the link type, rationale and evidence URL |
| `watchlist` | profiles ↔ threat_actors | A user follows many actors; an actor is followed by many users |

## Access control (row-level security)

RLS is enabled on all 8 tables.

| Table | Read | Write |
| --- | --- | --- |
| The 6 dataset tables | any signed-in user | admins only |
| `watchlist` | own rows | own rows |
| `profiles` | own row | own `username` and `avatar_path` only; `is_admin` can't be changed through the API |


## Storage: persona profile pictures

Profile pictures live in a private bucket, `persona-avatars`, with the same rules as the tables: signed-in users read, admins write.

## User profile pictures

Authenticated users can read and write objects in their own `{user_id}/` folder of the private `profile-avatars` bucket. The app stores `{user_id}/{sha256}.{ext}` and signs URLs on read.

## Dataset queries (migration 0003)

The security-invoker functions `matching_actors(term)` and `matching_personas(term)` perform literal, case-insensitive substring searches under the caller’s RLS policies. The computed relationship `graph_personas(threat_actors)` returns attributed personas and explicitly linked unattributed candidates. The computed field `activity_time(threat_actors)` falls back to creation time for older rows. The security-invoker view `platform_counts` groups visible personas by platform.

The live dataset contains historical duplicates of undirected links. Migration 0003 preserves them. After 0006, the trigger applies to authenticated callers. The postgres collector may replay or add parallel evidence rows. For app writes it serializes new writes for the same unordered persona pair and link type and rejects duplicates with a unique violation. Editing just the rationale or evidence on a historical link remains supported.

The `motivation_counts` view also uses invoker security. The dashboard helper fills absent motivation categories with a zero count.

Migration 0004 requires a trimmed username of 1–80 characters without control characters. When both persona observation dates are known, first_seen must precede or equal last_seen. Migration 0005 provides `watchlist_page(sort_by, requested_offset)`, an invoker RPC scoped to auth.uid() that returns ten entries, activity, total and offset. Migration 0006 grants authenticated admins (through RLS) column-level updates for message evidence and PGP armored material. It also restricts default privileges for objects created by postgres and grants execution on the public RPCs to their intended roles.
