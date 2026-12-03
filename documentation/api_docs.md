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
| GET | `/api/search` | Auth |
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
| DELETE | `/api/pgp-keys/:id` | Admin |
| POST | `/api/personas/:id/pgp-keys` | Admin |
| DELETE | `/api/personas/:id/pgp-keys/:keyId` | Admin |
| GET | `/api/links` | Auth |
| POST | `/api/links` | Admin |
| PATCH | `/api/links/:id` | Admin |
| DELETE | `/api/links/:id` | Admin |
| GET | `/api/personas/:id/messages` | Auth |
| POST | `/api/personas/:id/messages` | Admin |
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
- **Input:** any field from `POST /api/actors`
- **Output:** `200 Actor`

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

### `DELETE /api/messages/:id`

- **Access:** Admin
- **Input:** none
- **Output:** `204`

## Watchlist (per user)

### `GET /api/watchlist`

- **Access:** Auth
- **Input:** none
- **Output:** `200 WatchlistItem[]`, the caller's own entries

### `PUT /api/watchlist/:actorId`

- **Access:** Auth
- **Input:** `{ note? }`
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

type Motivation = "financial" | "espionage" | "hacktivism" | "unknown";
type LinkType = "shared_pgp_key" | "signed_message" | "profile_cross_link" | "shared_onion_service" | "other";
type KeyProof = "posted_on_profile" | "signed_message" | "keyserver_only";

interface Profile {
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