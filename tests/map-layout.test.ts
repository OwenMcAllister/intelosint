import { expect, it } from "vitest";
import {
  placeNodes,
  route,
  HUB,
  intersects,
} from "@/app/components/graph/network-layout";
import type { Graph } from "@/app/types/api";

it.each([1, 2, 4, 17, 31])(
  "places and routes %i personas deterministically",
  (count) => {
    const graph: Graph = {
      actor: { id: "actor", name: "Fixture" },
      nodes: Array.from({ length: count }, (_, i) => ({
        id: String(i),
        label: String(i),
        platform: "Forum",
        attributed: count !== 17 || i !== 16,
        avatar_url: null,
      })),
      edges: [],
    };
    const link = (source: string, target: string) =>
      graph.edges.push({
        source,
        target,
        kind: "link",
        link_type: "other",
        fingerprint: null,
      });
    if (count === 31 || count === 4)
      for (let i = 1; i < count; i++) link(String(i - 1), String(i));
    if (count === 17) {
      for (let i = 0; i < 5; i++) link(String(i), "16");
      graph.edges.push({
        source: "0",
        target: "1",
        kind: "shared_key",
        link_type: null,
        fingerprint: "FAFAFAFA",
      });
    }
    if (count === 4) {
      link("0", "2");
      link("1", "3");
      link("1", "0");
      link("3", "0");
    }
    const points = placeNodes(graph);
    expect(
      placeNodes({
        ...graph,
        nodes: [...graph.nodes].reverse(),
        edges: [...graph.edges].reverse(),
      }),
    ).toEqual(points);
    for (const [id, p] of points)
      for (const [other, q] of points)
        if (id !== other)
          expect(Math.abs(p.x - q.x) >= 178 || Math.abs(p.y - q.y) >= 50).toBe(
            true,
          );
    const pairs = [
      ...graph.edges,
      ...graph.nodes
        .filter((n) => n.attributed)
        .map((n) => ({ source: HUB, target: n.id })),
    ];
    for (const pair of pairs) {
      const { source, target } = pair;
      const path = route(
        points,
        source,
        target,
        "fingerprint" in pair && pair.fingerprint ? 28 : 0,
      );
      for (const [id, p] of points)
        if (id !== source && id !== target)
          for (let i = 1; i < path.length; i++)
            expect(intersects(path[i - 1], path[i], p, 1)).toBe(false);
    }
  },
);
