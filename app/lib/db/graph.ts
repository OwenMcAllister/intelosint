import "server-only";

import type { Graph, GraphEdge, GraphNode, Uuid } from "@/types/api";
import type { Tables } from "@/app/types/database";

import { signAvatarUrls } from "./avatars";
import { toDbError } from "./errors";
import { collectAvatarPaths, PERSONA_COLUMNS } from "./personas";
import type { PersonaRow } from "./personas";
import type { DbClient } from "./shared";

// Backs GET /api/actors/:id/graph.
//
// Nodes: the actor's personas, plus "candidates": unattributed personas that
// a link connects to one of them. Personas attributed to a different actor
// are left out, even if linked; that link appears on the other actor's map.
//
// Edges: every link between two nodes, plus a "shared_key" edge between each
// pair of nodes that hold the same PGP key.

type LinkEndpointRow = Pick<Tables<"persona_links">, "source_persona_id" | "target_persona_id" | "link_type">;

interface KeyHolding {
  persona_id: string;
  pgp_key_id: string;
  fingerprint: string;
}

// ---------------------------------------------------------------------------
// Pure helpers (no database access, easy to test)
// ---------------------------------------------------------------------------

/** Ids at the far end of a link from the attributed personas, not already attributed. */
export function findLinkedIds(links: LinkEndpointRow[], attributedIds: Set<string>): Set<string> {
  const linkedIds = new Set<string>();

  for (const link of links) {
    if (!attributedIds.has(link.source_persona_id)) {
      linkedIds.add(link.source_persona_id);
    }

    if (!attributedIds.has(link.target_persona_id)) {
      linkedIds.add(link.target_persona_id);
    }
  }

  return linkedIds;
}

/** A "link" edge for every link whose two ends are both nodes. */
export function buildLinkEdges(links: LinkEndpointRow[], nodeIds: Set<string>): GraphEdge[] {
  const edges: GraphEdge[] = [];

  for (const link of links) {
    const bothEndsAreNodes = nodeIds.has(link.source_persona_id) && nodeIds.has(link.target_persona_id);

    if (!bothEndsAreNodes) {
      continue;
    }

    edges.push({
      source: link.source_persona_id,
      target: link.target_persona_id,
      kind: "link",
      link_type: link.link_type,
      fingerprint: null,
    });
  }

  return edges;
}

interface KeyGroup {
  fingerprint: string;
  personaIds: string[];
}

/**
 * A "shared_key" edge between every pair of personas that hold the same key.
 * A key held by n personas gives n * (n - 1) / 2 edges: 3 holders -> 3 edges.
 */
export function buildSharedKeyEdges(holdings: KeyHolding[]): GraphEdge[] {
  const groupsByKey = new Map<string, KeyGroup>();

  for (const holding of holdings) {
    let group = groupsByKey.get(holding.pgp_key_id);

    if (group === undefined) {
      group = { fingerprint: holding.fingerprint, personaIds: [] };
      groupsByKey.set(holding.pgp_key_id, group);
    }

    group.personaIds.push(holding.persona_id);
  }

  const edges: GraphEdge[] = [];

  for (const group of groupsByKey.values()) {
    const holders = group.personaIds;

    for (let first = 0; first < holders.length; first++) {
      for (let second = first + 1; second < holders.length; second++) {
        edges.push({
          source: holders[first] as string,
          target: holders[second] as string,
          kind: "shared_key",
          link_type: null,
          fingerprint: group.fingerprint,
        });
      }
    }
  }

  return edges;
}

function toGraphNode(row: PersonaRow, signedUrls: Map<string, string>, isAttributed: boolean): GraphNode {
  let avatarUrl: string | null = null;

  if (row.avatar_path !== null) {
    const signedUrl = signedUrls.get(row.avatar_path);
    avatarUrl = signedUrl === undefined ? null : signedUrl;
  }

  return {
    id: row.id,
    label: row.handle,
    platform: row.platform,
    avatar_url: avatarUrl,
    attributed: isAttributed,
  };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

async function loadLinksTouching(supabase: DbClient, personaIds: string[]): Promise<LinkEndpointRow[]> {
  // Ids come from our own query results, so they're safe in a raw .or() string.
  const idList = personaIds.join(",");

  const { data, error } = await supabase
    .from("persona_links")
    .select("source_persona_id, target_persona_id, link_type")
    .or(`source_persona_id.in.(${idList}),target_persona_id.in.(${idList})`);

  if (error) {
    throw toDbError(error);
  }

  return data;
}

async function loadUnattributedPersonas(supabase: DbClient, personaIds: string[]): Promise<PersonaRow[]> {
  if (personaIds.length === 0) {
    return [];
  }

  const { data, error } = await supabase
    .from("personas")
    .select(PERSONA_COLUMNS)
    .in("id", personaIds)
    .is("actor_id", null);

  if (error) {
    throw toDbError(error);
  }

  return data;
}

async function loadKeyHoldings(supabase: DbClient, personaIds: string[]): Promise<KeyHolding[]> {
  const { data, error } = await supabase
    .from("persona_pgp_keys")
    .select("persona_id, pgp_key_id, pgp_keys(fingerprint)")
    .in("persona_id", personaIds);

  if (error) {
    throw toDbError(error);
  }

  return data.map((row) => {
    const holding: KeyHolding = {
      persona_id: row.persona_id,
      pgp_key_id: row.pgp_key_id,
      fingerprint: row.pgp_keys.fingerprint,
    };

    return holding;
  });
}

/**
 * Builds everything the map draws for one actor. Returns null if the actor
 * doesn't exist, and an empty graph for an actor with no personas.
 */
export async function buildActorGraph(supabase: DbClient, actorId: Uuid): Promise<Graph | null> {
  // 1. The actor and its personas.
  const actorResult = await supabase
    .from("threat_actors")
    .select("id, name")
    .eq("id", actorId)
    .maybeSingle();

  if (actorResult.error) {
    throw toDbError(actorResult.error);
  }

  if (actorResult.data === null) {
    return null;
  }

  const actor = actorResult.data;

  const personasResult = await supabase.from("personas").select(PERSONA_COLUMNS).eq("actor_id", actorId);

  if (personasResult.error) {
    throw toDbError(personasResult.error);
  }

  const attributedRows = personasResult.data;

  if (attributedRows.length === 0) {
    return { actor, nodes: [], edges: [] };
  }

  const attributedIds = new Set(attributedRows.map((row) => row.id));

  // 2. Links touching those personas, and the unattributed personas they reach.
  const links = await loadLinksTouching(supabase, Array.from(attributedIds));
  const linkedIds = findLinkedIds(links, attributedIds);
  const candidateRows = await loadUnattributedPersonas(supabase, Array.from(linkedIds));

  const nodeIds = new Set(attributedIds);

  for (const row of candidateRows) {
    nodeIds.add(row.id);
  }

  // 3. Keys held by any node.
  const holdings = await loadKeyHoldings(supabase, Array.from(nodeIds));

  // 4. Sign every node's avatar in one call, then assemble.
  const allRows = [...attributedRows, ...candidateRows];
  const signedUrls = await signAvatarUrls(supabase, collectAvatarPaths(allRows));

  const attributedNodes = attributedRows.map((row) => toGraphNode(row, signedUrls, true));
  const candidateNodes = candidateRows.map((row) => toGraphNode(row, signedUrls, false));

  const linkEdges = buildLinkEdges(links, nodeIds);
  const sharedKeyEdges = buildSharedKeyEdges(holdings);

  return {
    actor,
    nodes: [...attributedNodes, ...candidateNodes],
    edges: [...linkEdges, ...sharedKeyEdges],
  };
}