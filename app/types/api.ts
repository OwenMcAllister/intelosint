// Shapes API call and resp. These match documentation/api_docs.md

export type Uuid = string;
export type Timestamp = string;
export type IsoDate = string;

export type Motivation = 
"financial" 
| "espionage" 
| "other"
| "hacktivism" 
| "unknown";

export type LinkType = 
"shared_pgp_key" 
| "signed_message"
| "profile_cross_link"
| "shared_onion_service"
| "other";

export type KeyProof =
"posted_on_profile"
| "signed_message"
| "keyserver_only";

export interface Profile {
    avatar_url: string | null;
    id: Uuid;
    username: string;
    is_admin: boolean;
    created_at: Timestamp;
}

export interface Actor {
    id: Uuid;
    name: string;
    aliases: string[];
    summary: string | null;
    motivation: Motivation;
    persona_count: number;
    on_watchlist: boolean;
    created_at: Timestamp;
    updated_at: Timestamp;
}


export interface Persona {
  id: Uuid;
  actor_id: Uuid | null;
  platform: string;
  handle: string;
  profile_url: string | null;
  avatar_url: string | null;
  avatar_sha256: string | null;
  avatar_source_url: string | null;
  first_seen: IsoDate | null;
  last_seen: IsoDate | null;
  notes: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface PgpKey {
  id: Uuid;
  fingerprint: string;
  armored_key: string | null;
  created_at: Timestamp;
}

export interface PersonaKey {
  persona_id: Uuid;
  pgp_key_id: Uuid;
  fingerprint: string;
  proof: KeyProof;
  proof_url: string | null;
  created_at: Timestamp;
}

export interface Link {
  id: Uuid;
  source_persona_id: Uuid;
  target_persona_id: Uuid;
  link_type: LinkType;
  rationale: string;
  evidence_url: string | null;
  created_at: Timestamp;
}

export interface Message {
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

export interface WatchlistItem {
  actor: Actor;
  note: string | null;
  created_at: Timestamp;
}

export interface SearchResults {
  actors: Actor[];
  personas: Persona[];
  pgp_keys: PgpKey[];
}

export type EdgeKind = "link" | "shared_key";

export interface GraphNode {
  id: Uuid; // persona id
  label: string; // handle
  platform: string;
  avatar_url: string | null;
  attributed: boolean; // false for linked candidates
}

export interface GraphEdge {
  link_id?: Uuid | null;
  rationale?: string | null;
  evidence_url?: string | null;
  source: Uuid;
  target: Uuid;
  kind: EdgeKind;
  link_type: LinkType | null;
  fingerprint: string | null;
}

export interface GraphActor {
  id: Uuid;
  name: string;
}

export interface Graph {
  actor: GraphActor;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

// Request bodies

export interface ProfileUpdateInput {
  username: string;
}

export interface ActorCreateInput {
  name: string;
  aliases?: string[];
  summary?: string | null;
  motivation?: Motivation;
}

export type ActorUpdateInput = Partial<ActorCreateInput> & { expected_updated_at?: Timestamp };

export interface PersonaCreateInput {
  platform: string;
  handle: string;
  actor_id?: Uuid | null;
  profile_url?: string | null;
  avatar_source_url?: string | null;
  first_seen?: IsoDate | null;
  last_seen?: IsoDate | null;
  notes?: string | null;
}

export type PersonaUpdateInput = Partial<PersonaCreateInput> & { expected?: Partial<PersonaCreateInput> };

export interface PgpKeyCreateInput {
  fingerprint: string;
  armored_key?: string | null;
}

export interface PersonaKeyCreateInput {
  pgp_key_id: Uuid;
  proof: KeyProof;
  proof_url?: string | null;
}

export interface LinkCreateInput {
  persona_a_id: Uuid;
  persona_b_id: Uuid;
  link_type: LinkType;
  rationale: string;
  evidence_url?: string | null;
}

export interface LinkUpdateInput {
  expected?: Partial<Pick<Link, "link_type" | "rationale" | "evidence_url">>;
  link_type?: LinkType;
  rationale?: string;
  evidence_url?: string | null;
}

export interface MessageCreateInput {
  posted_at: Timestamp;
  url?: string | null;
  excerpt?: string | null;
  is_pgp_signed?: boolean;
  signing_key_id?: Uuid | null;
  metadata?: Record<string, unknown>;
}

export interface WatchlistUpsertInput {
  only_if_exists?: boolean;
  note?: string | null;
}