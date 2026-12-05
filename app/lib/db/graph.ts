import type { Graph, GraphEdge } from "@/app/types/api";
import { type Client, read } from "./common";
import { signPersonas } from "./avatars";
export async function getActorGraph(
  client: Client,
  id: string,
): Promise<Graph> {
  const { graph_personas: rows, ...actor } = read(
    await client
      .from("threat_actors")
      .select("id,name,graph_personas(*)")
      .eq("id", id)
      .single(),
  );
  const ids = rows.map((r) => r.id);
  if (!ids.length) return { actor, nodes: [], edges: [] };
  const [personas, links, keys] = await Promise.all([
    signPersonas(client, rows),
    client
      .from("persona_links")
      .select("id,source_persona_id,target_persona_id,link_type,rationale,evidence_url")
      .in("source_persona_id", ids)
      .in("target_persona_id", ids),
    client
      .from("persona_pgp_keys")
      .select("persona_id,pgp_keys(fingerprint)")
      .in("persona_id", ids)
      .order("persona_id"),
  ]);
  const nodes = personas.map((p) => ({
    id: p.id,
    label: p.handle,
    platform: p.platform,
    avatar_url: p.avatar_url,
    attributed: p.actor_id === actor.id,
  }));
  const edges: GraphEdge[] = read(links).map((l) => ({
    link_id: l.id,
    rationale: l.rationale,
    evidence_url: l.evidence_url,
    source: l.source_persona_id!,
    target: l.target_persona_id!,
    kind: "link",
    link_type: l.link_type,
    fingerprint: null,
  }));
  const groups = new Map<string, string[]>();
  for (const {
    persona_id,
    pgp_keys: { fingerprint },
  } of read(keys)) {
    const members = groups.get(fingerprint) ?? [];
    for (const source of members)
      edges.push({
        source,
        target: persona_id,
        kind: "shared_key",
        link_type: null,
        fingerprint,
      });
    members.push(persona_id);
    groups.set(fingerprint, members);
  }
  return { actor, nodes, edges };
}
