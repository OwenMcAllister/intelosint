# Intelosint DB Schema

Supabase Postgres, Auth and Storage. Admins curate one shared dataset of threat actors, their online personas, the PGP keys those personas use and links between personas. Every signed in user can read and search all of it, and keeps a private watchlist of actors to follow.
## Diagram

![db diagram](db_schema.png)

## Enums

| Enum | Values |
| --- | --- |
| `actor_motivation` | `financial`, `espionage`, `hacktivism`, `unknown` |
| `link_type` | `shared_pgp_key`, `signed_message`, `profile_cross_link`, `shared_onion_service`, `other` |
| `key_proof` | `posted_on_profile`, `signed_message`, `keyserver_only` |

## Tables

### profiles

One row per user, created by a trigger when someone signs up.

| Column | Type | Constraints and foreign keys |
| --- | --- | --- |
| `id` | uuid | PK; FK → `auth.users.id`, on delete cascade |
| `username` | text | not null, unique |
| `is_admin` | boolean | not null, default false, set in the Supabase dashboard |
| `created_at` | timestamptz | |

### threat_actors

| Column | Type | Constraints and foreign keys |
| --- | --- | --- |
| `id` | uuid | PK |
| `name` | text | not null, unique |
| `aliases` | text[] | not null, default `'{}'` |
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
| `source_persona_id` | uuid | not null. FK → `personas.id`, on delete cascade |
| `target_persona_id` | uuid | not null. FK → `personas.id`, on delete cascade |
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
| `profiles` | own row | own `username` only; `is_admin` can't be changed through the API |


## Storage: persona profile pictures

Profile pictures live in a private bucket, `persona-avatars`, with the same rules as the tables: signed-in users read, admins write.