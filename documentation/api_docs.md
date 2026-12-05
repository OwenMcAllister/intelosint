# Intelosint API Documentation

REST over JSON served by Next.js route handlers under `/api`. Every endpoint requires an authenticated user. Writes to the shared dataset also require admin.

## Authentication

Sign up, sign in and sign out go straight through the Supabase Auth client SDK, so there are no custom auth endpoints. `@supabase/ssr` keeps the session in cookies.

## Access levels

| Label | Who can call it |
| --- | --- |
| Auth | Any signed in user |
| Admin | Signed in user with `profiles.is_admin = true`. Others get `403` |


---
 
## Endpoint summary
 
| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/me` | Auth |
| PATCH | `/api/me` | Auth |
| PUT | `/api/me/avatar` | Auth |
| DELETE | `/api/me/avatar` | Auth |
| GET | `/api/search` | Auth |
| POST | `/api/import/lookup` | Admin |
| GET | `/api/actors` | Auth |
| POST | `/api/actors` | Admin |
| GET | `/api/actors/:id` | Auth |
| PATCH | `/api/actors/:id` | Admin |
| DELETE | `/api/actors/:id` | Admin |
| GET | `/api/actors/:id/graph` | Auth |
| GET | `/api/personas` | Auth |
| POST | `/api/personas` | Admin |
| GET | `/api/personas/:id` | Auth |
| PATCH | `/api/personas/:id` | Admin |
| DELETE | `/api/personas/:id` | Admin |
| PUT | `/api/personas/:id/avatar` | Admin |
| DELETE | `/api/personas/:id/avatar` | Admin |
| GET | `/api/pgp-keys` | Auth |
| POST | `/api/pgp-keys` | Admin |
| GET | `/api/pgp-keys/:id` | Auth |
| PATCH | `/api/pgp-keys/:id` | Admin |
| DELETE | `/api/pgp-keys/:id` | Admin |
| POST | `/api/personas/:id/pgp-keys` | Admin |
| DELETE | `/api/personas/:id/pgp-keys/:keyId` | Admin |
| GET | `/api/links` | Auth |
| POST | `/api/links` | Admin |
| PATCH | `/api/links/:id` | Admin |
| DELETE | `/api/links/:id` | Admin |
| GET | `/api/personas/:id/messages` | Auth |
| POST | `/api/personas/:id/messages` | Admin |
| PATCH | `/api/messages/:id` | Admin |
| DELETE | `/api/messages/:id` | Admin |
| GET | `/api/watchlist` | Auth |
| PUT | `/api/watchlist/:actorId` | Auth |
| DELETE | `/api/watchlist/:actorId` | Auth |
 
---

## Current user

### `GET /api/me`

- **Access:** Auth
- **Input:** none
- **Output:** `200 Profile`. The UI uses `is_admin` to decide whether to show edit controls.

### `PATCH /api/me`

- **Access:** Auth
- **Input:** `{ username }`
- **Output:** `200 Profile`. `409` if the username is taken.

### `PUT /api/me/avatar`

Send multipart field `file` containing a PNG, JPEG, WebP or GIF up to 4 MiB. Returns `200 Profile` with a five-minute signed URL. Invalid files return `400`. A successful replacement removes the old picture.

### `DELETE /api/me/avatar`

Clears the current user’s picture and returns `204`, including when the account has no picture.

## Search

### `GET /api/search`

- **Access:** Auth
- **Input:** query `?q=` (at least 2 characters)
- **Output:** `200 SearchResults`. Matches actors by name or alias, personas by handle, and PGP keys by full fingerprint or its last 16 characters.

## Threat actors

### `GET /api/actors`

- **Access:** Auth
- **Input:** query `?q=&motivation=&limit=&offset=`
- **Output:** `200 Actor[]`

### `POST /api/actors`

- **Access:** Admin
- **Input:** `{ name, aliases?, summary?, motivation? }`
- **Output:** `201 Actor`. `409` if the name exists.

### `GET /api/actors/:id`

- **Access:** Auth
- **Input:** none
- **Output:** `200 Actor` plus `personas: Persona[]`

### `PATCH /api/actors/:id`

- **Access:** Admin
- **Input:** actor fields from `POST /api/actors` and optional `expected_updated_at` copied from the displayed actor.
- **Output:** `200 Actor` with its new version, or `409 stale_write` if the version has changed.

### `DELETE /api/actors/:id`

- **Access:** Admin
- **Input:** none
- **Output:** `204`. (`actor_id` set to null).

### `GET /api/actors/:id/graph`

- **Access:** Auth
- **Input:** none
- **Output:** `200 Graph` (see [Graph endpoint](#graph-endpoint))

## Personas

### `GET /api/personas`

- **Access:** Auth
- **Input:** query `?actor_id=&platform=&unattributed=true&q=&limit=&offset=`
- **Output:** `200 Persona[]`

### `POST /api/personas`

- **Access:** Admin
- **Input:** `{ platform, handle, actor_id?, profile_url?, avatar_url?, first_seen?, last_seen?, notes? }`
- **Output:** `201 Persona`. `409` if the handle already exists on that platform.

### `GET /api/personas/:id`

- **Access:** Auth
- **Input:** none
- **Output:** `200 Persona` plus `pgp_keys: PersonaKey[]` and `links: Link[]`

### `PATCH /api/personas/:id`

- **Access:** Admin
- **Input:** any field from `POST /api/personas`. Send `actor_id: null` to unattribute.
- **Output:** `200 Persona`

### `DELETE /api/personas/:id`

- **Access:** Admin
- **Input:** none
- **Output:** `204`. The persona's links, key attachments and messages are deleted with it.


## Persona profile pictures
 
Profile pictures are stored in the private Supabase Storage bucket `persona-avatars` at `{persona_id}/{sha256}.{ext}`. The database keeps only the path.
 
### `PUT /api/personas/:id/avatar`
 
- **Access:** Admin
- **Input:** `multipart/form-data` with
  - `file`: the image (PNG, JPEG, WebP or GIF, max 4 MB)
  - `source_url` (optional): where the picture was originally found
- **Output:** `200 Persona` with a fresh signed `avatar_url`. `400` for a wrong file type or an oversize file.
The handler hashes the file, uploads it, saves `avatar_path`, `avatar_sha256` and `avatar_source_url`, then deletes the previous image if there was one. Uploading again replaces the picture.
 
### `DELETE /api/personas/:id/avatar`
 
- **Access:** Admin
- **Input:** none
- **Output:** `204`. Deletes the image from the bucket and clears the three avatar columns.


## PGP keys

### `GET /api/pgp-keys`

- **Access:** Auth
- **Input:** query `?fingerprint=&limit=&offset=`
- **Output:** `200 PgpKey[]`

### `POST /api/pgp-keys`

- **Access:** Admin
- **Input:** `{ fingerprint, armored_key? }`
- **Output:** `201 PgpKey`. `409` if the fingerprint exists.

### `GET /api/pgp-keys/:id`

- **Access:** Auth
- **Input:** none
- **Output:** `200 PgpKey` plus `personas: Persona[]`, every persona using the key.

### `PATCH /api/pgp-keys/:id`

- **Access:** Admin
- **Input:** `{ armored_key: string | null }`
- **Output:** `200 PgpKey` with the original ID and fingerprint, or `404` for a missing key.

### `DELETE /api/pgp-keys/:id`

- **Access:** Admin
- **Input:** none
- **Output:** `204`

### `POST /api/personas/:id/pgp-keys`

- **Access:** Admin
- **Input:** `{ pgp_key_id, proof, proof_url? }`
- **Output:** `201 PersonaKey`; `409` if the key is already attached.

### `DELETE /api/personas/:id/pgp-keys/:keyId`

- **Access:** Admin
- **Input:** none
- **Output:** `204`

## Persona links

### `GET /api/links`

- **Access:** Auth
- **Input:** query `?persona_id=&link_type=`
- **Output:** `200 Link[]`

### `POST /api/links`

- **Access:** Admin
- **Input:** `{ persona_a_id, persona_b_id, link_type, rationale, evidence_url? }`
- **Output:** `201 Link`. `400` if both ids are the same. `409` if that link exists.


### `PATCH /api/links/:id`

- **Access:** Admin
- **Input:** `{ link_type?, rationale?, evidence_url? }`
- **Output:** `200 Link`

### `DELETE /api/links/:id`

- **Access:** Admin
- **Input:** none
- **Output:** `204`

## Messages

### `GET /api/personas/:id/messages`

- **Access:** Auth
- **Input:** query `?signed=true&limit=&offset=`
- **Output:** `200 Message[]`, newest first

### `POST /api/personas/:id/messages`

- **Access:** Admin
- **Input:** `{ posted_at, url?, excerpt?, is_pgp_signed?, signing_key_id?, metadata? }`
- **Output:** `201 Message`

### `PATCH /api/messages/:id`

- **Access:** Admin
- **Input:** a nonempty subset of the message creation fields. Supplying `metadata` replaces the object. Omitted fields retain their values.
- **Output:** `200 Message` with the original ID, or `404` for a missing message.

### `DELETE /api/messages/:id`

- **Access:** Admin
- **Input:** none
- **Output:** `204`

## Watchlist (per user)

### `GET /api/watchlist`

- **Access:** Auth
- **Input:** query `?limit=&offset=`
- **Output:** `200 WatchlistItem[]`, the caller's own entries

### `PUT /api/watchlist/:actorId`

- **Access:** Auth
- **Input:** `{ note?, only_if_exists? }`. Send `only_if_exists: true` when editing a note to receive `404` if the watch was removed.
- **Output:** `200 WatchlistItem`. Adds the actor to the caller's watchlist, or updates the note if it is already there.

### `DELETE /api/watchlist/:actorId`

- **Access:** Auth
- **Input:** none
- **Output:** `204`

## Graph endpoint

`GET /api/actors/:id/graph` returns everything the map draws for one actor:

- the actor's personas
- any unattributed persona linked to one of them, drawn as a candidate
- the edges between them, from `persona_links` and, for personas that share a PGP key, from `persona_pgp_keys`

The handler builds this with 3 queries, so the frontend needs a single call.

---

## Types

Fields typed `| null` are always present but may be null.

```ts
type Uuid = string;
type Timestamp = string; // ISO 8601, UTC

type Motivation = "financial" | "espionage" | "hacktivism" | "other" | "unknown";
type LinkType = "shared_pgp_key" | "signed_message" | "profile_cross_link" | "shared_onion_service" | "other";
type KeyProof = "posted_on_profile" | "signed_message" | "keyserver_only";

interface Profile {
  avatar_url: string | null;
  id: Uuid;
  username: string;
  is_admin: boolean;
  created_at: Timestamp;
}

interface Actor {
  id: Uuid;
  name: string;
  aliases: string[];
  summary: string | null;
  motivation: Motivation;
  persona_count: number;
  on_watchlist: boolean; // for the calling user
  created_at: Timestamp;
  updated_at: Timestamp;
}

interface Persona {
  id: Uuid;
  actor_id: Uuid | null;
  platform: string;
  handle: string;
  profile_url: string | null;
  avatar_url: string | null;
  avatar_sha256: string | null;
  avatar_source_url: string | null;
  first_seen: string | null; // YYYY-MM-DD
  last_seen: string | null; // YYYY-MM-DD
  notes: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

interface PgpKey {
  id: Uuid;
  fingerprint: string;
  armored_key: string | null;
  created_at: Timestamp;
}

interface PersonaKey {
  persona_id: Uuid;
  pgp_key_id: Uuid;
  fingerprint: string;
  proof: KeyProof;
  proof_url: string | null;
  created_at: Timestamp;
}

interface Link {
  id: Uuid;
  source_persona_id: Uuid;
  target_persona_id: Uuid;
  link_type: LinkType;
  rationale: string;
  evidence_url: string | null;
  created_at: Timestamp;
}

interface Message {
  id: Uuid;
  persona_id: Uuid;
  posted_at: Timestamp;
  url: string | null;
  excerpt: string | null;
  is_pgp_signed: boolean;
  signing_key_id: Uuid | null;
  metadata: Record<string, unknown>;
  created_at: Timestamp;
}

interface WatchlistItem {
  actor: Actor;
  note: string | null;
  created_at: Timestamp;
}

interface SearchResults {
  actors: Actor[];
  personas: Persona[];
  pgp_keys: PgpKey[];
}

type EdgeKind = "link" | "shared_key";

interface GraphNode {
  id: Uuid; // persona id
  label: string; // handle
  platform: string;
  avatar_url: string | null;
  attributed: boolean; // false for linked candidates
}

interface GraphEdge {
  link_id?: Uuid | null;
  rationale?: string | null;
  evidence_url?: string | null;
  source: Uuid;
  target: Uuid;
  kind: EdgeKind;
  link_type: LinkType | null; // set when kind is "link"
  fingerprint: string | null; // set when kind is "shared_key"
}

interface GraphActor {
  id: Uuid;
  name: string;
}

interface Graph {
  actor: GraphActor;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

interface ErrorBody {
  code: string; // e.g. "validation_failed"
  message: string;
}

interface ApiError {
  error: ErrorBody;
}
```
All collection reads accept `limit` (default 25, capped at 100) and `offset` (default 0). Search applies this window independently to each category. Search treats punctuation literally. Fingerprint queries accept grouped hex, lowercase and an optional `0x` prefix. Persona responses also include nullable `avatar_sha256` and `avatar_source_url`. JSON persona writes accept `avatar_source_url` (or `avatar_url` as a source URL). Upload bytes to the multipart avatar endpoint to obtain a signed image URL.

## Import file format

Download `/import-example.json` for a complete synthetic file. Supply one UTF-8 JSON object with optional arrays in any order. The limit is 2 MiB per file and 500 records per section. Fields follow the create endpoints above, with these natural-key substitutions:

- `actors` uses the exact actor name as its identity.
- `personas` uses the exact platform and handle pair. Optional `actor` contains an actor name.
- `pgp_keys` uses a full fingerprint (40 or 64 hex digits, whitespace and leading 0x accepted).
- `persona_keys` uses `persona: {platform, handle}` and `fingerprint` together, plus the required proof.
- `links` uses `persona_a` and `persona_b` objects. The unordered pair and link_type identify a link.
- `messages` uses a persona object and optional signing_fingerprint. Persona, posted_at (normalized to UTC microseconds, discarding fractional digits after the sixth before storage), URL and excerpt identify a message for import purposes.

References can resolve to existing records or records in the same file. Duplicate input identities and unresolved dependencies prevent starting the run. Existing records are skipped without updating their other fields. For actors alone, use a CSV with a required name header and optional aliases, summary and motivation columns. Separate aliases with semicolons. Double-quote fields containing commas, line breaks or quotes (double each embedded quote).

## Optional write extensions

JSON mutations require Content-Type application/json, optionally with a charset. Other media types return 415. Repeated JSON keys return 400. Validation errors may include a string field in error.field.

- Admin POST /api/import/lookup accepts up to 100 natural keys per JSON array. Use objects containing kind actor and name, kind persona and platform/handle, or kind pgp and fingerprint. The response contains matching importer key/UUID pairs.
- Admin POST /api/personas/:id/messages accepts optional import_deduplicate. True checks the current persona, posting instant, URL and excerpt in a serialized database transaction and creates a fresh ID. Concurrent matching imports return one 201 and a 409 conflict for each competing insert. Ordinary creates use random IDs. Import preview and execution also recognize matching older rows with random IDs.

Message PATCH accepts only changed fields plus an optional `expected` object containing previous values for those fields. A mismatching value returns 409 stale_write.
