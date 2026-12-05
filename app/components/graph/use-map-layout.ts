import { useState } from "react";
import type { Graph } from "@/app/types/api";
import { placeNodes } from "./network-layout";

export function useMapLayout(graph: Graph) {
  const [layout, setLayout] = useState(() => ({
    graph,
    points: placeNodes(graph),
  }));
  if (graph !== layout.graph) {
    const points = placeNodes(
      graph,
      graph.actor.id === layout.graph.actor.id ? layout.points : undefined,
    );
    setLayout({ graph, points });
    return points;
  }
  return layout.points;
}
