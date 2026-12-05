import type { Graph } from "@/app/types/api";

export type Point = { x: number; y: number };
export const HUB = "@actor";
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const overlaps = (a: Point, b: Point) =>
  Math.abs(a.x - b.x) < 195 && Math.abs(a.y - b.y) < 66;

export function placeNodes(graph: Graph, previous = new Map<string, Point>()) {
  const points = new Map([[HUB, { x: 0, y: 0 }]]);
  const nodes = [...graph.nodes].sort((a, b) => a.id.localeCompare(b.id));
  const neighbors = new Map(nodes.map((n) => [n.id, new Set<string>()]));
  for (const e of graph.edges) {
    neighbors.get(e.source)?.add(e.target);
    neighbors.get(e.target)?.add(e.source);
  }
  for (const n of nodes) {
    const p = previous.get(n.id);
    if (p) points.set(n.id, p);
  }
  // Walk each connected component before assigning the next arc.
  const order: string[] = [];
  function visit(id: string) {
    if (order.includes(id)) return;
    order.push(id);
    for (const next of [...neighbors.get(id)!].sort()) visit(next);
  }
  for (const n of nodes.sort(
    (a, b) => neighbors.get(b.id)!.size - neighbors.get(a.id)!.size,
  ))
    visit(n.id);
  const slots: Point[] = [];
  if (nodes.length <= 5) {
    for (let i = 0; i < nodes.length; i++) {
      const angle =
        (2 * Math.PI * i) / nodes.length +
        (nodes.length === 4 ? Math.PI / 4 : 0);
      slots.push({
        x: Math.round(
          (nodes.length === 1 ? 202 : nodes.length === 2 ? 56 : 256) *
            Math.cos(angle),
        ),
        y:
          nodes.length === 2
            ? i === 0
              ? 80
              : -80
            : Math.round(132 * Math.sin(angle)),
      });
    }
  }
  // Hexagonal shells leave diagonal corridors between the account cards.
  for (let radius = 1; slots.length < 2 * nodes.length + 8; radius++) {
    const ring: Point[] = [];
    for (let q = -radius; q <= radius; q++)
      for (let r = -radius; r <= radius; r++) {
        if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) === radius)
          ring.push({ x: 212 * (q + r / 2), y: 88 * r });
      }
    slots.push(
      ...ring.sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x)),
    );
  }
  for (const id of order) {
    if (points.has(id)) continue;
    const free = slots.find((p) =>
      [...points.values()].every((other) => !overlaps(p, other)),
    );
    const p = free ?? {
      x: Math.max(...[...points.values()].map((p) => p.x)) + 208,
      y: 0,
    };
    points.set(id, p);
  }
  // Place related cards on adjacent seats. Leave previously displayed cards pinned.
  if (graph.edges.length && nodes.length <= 40) {
    const pairs = [
      ...new Set(
        graph.edges.map((e) => JSON.stringify([e.source, e.target].sort())),
      ),
    ].map((key) => JSON.parse(key) as [string, string]);
    const movable = order.filter((id) => !previous.has(id));
    const score = () =>
      pairs.reduce((total, [source, target]) => {
        const a = points.get(source)!,
          b = points.get(target)!;
        let cost = distance(a, b);
        for (const [id, p] of points)
          if (id !== source && id !== target && intersects(a, b, p, 5))
            cost += 240;
        return total + cost;
      }, 0);
    let best = score();
    for (let pass = 0; pass < 4; pass++) {
      let improved = false;
      for (let i = 0; i < movable.length; i++)
        for (const right of movable.slice(i + 1)) {
          const left = movable[i],
            a = points.get(left)!,
            b = points.get(right)!;
          points.set(left, b);
          points.set(right, a);
          const cost = score();
          if (cost < best - 1) {
            best = cost;
            improved = true;
          } else {
            points.set(left, a);
            points.set(right, b);
          }
        }
      if (!improved) break;
    }
  }
  return points;
}

// Clip a segment to an axis-aligned padded card (slab intersection).
export function intersects(a: Point, b: Point, c: Point, padding = 3) {
  let lo = 0,
    hi = 1;
  for (const [axis, half] of [
    ["x", 89],
    ["y", 25],
  ] as const) {
    const delta = b[axis] - a[axis],
      offset = c[axis] - a[axis],
      r = half + padding;
    if (delta === 0) {
      if (Math.abs(offset) > r) return false;
      continue;
    }
    const t = (offset - r) / delta,
      u = (offset + r) / delta;
    lo = Math.max(lo, Math.min(t, u));
    hi = Math.min(hi, Math.max(t, u));
    if (lo > hi) return false;
  }
  return true;
}
function port(a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    f = 1 / Math.max(Math.abs(dx) / 89, Math.abs(dy) / 25);
  return { x: a.x + dx * f, y: a.y + dy * f };
}
export function route(
  points: Map<string, Point>,
  source: string,
  target: string,
  offset = 0,
) {
  const a = points.get(source)!,
    b = points.get(target)!;
  const obstacles = [...points]
    .filter(([id]) => id !== source && id !== target)
    .map(([, p]) => p);
  const clear = (p: Point, q: Point) =>
    obstacles.every((c) => !intersects(p, q, c));
  const mid = {
    x: (a.x + b.x) / 2 - (offset * (b.y - a.y)) / distance(a, b),
    y: (a.y + b.y) / 2 + (offset * (b.x - a.x)) / distance(a, b),
  };
  let path = [a, b];
  if (offset && clear(a, mid) && clear(mid, b)) path = [a, mid, b];
  else if (!clear(a, b)) {
    const vertices = [
      a,
      b,
      ...obstacles.flatMap((c) =>
        [-1, 1].flatMap((sx) =>
          [-1, 1].map((sy) => ({
            x: c.x + sx * (offset ? 100 : 97),
            y: c.y + sy * (offset ? 37 : 33),
          })),
        ),
      ),
    ];
    const costs = vertices.map(() => Infinity),
      parents = vertices.map(() => -1),
      visited = new Set<number>();
    costs[0] = 0;
    while (true) {
      let i = -1;
      for (let j = 0; j < vertices.length; j++)
        if (
          !visited.has(j) &&
          Number.isFinite(costs[j]) &&
          (i < 0 || costs[j] < costs[i])
        )
          i = j;
      if (i < 0 || i === 1) break;
      visited.add(i);
      for (let j = 1; j < vertices.length; j++) {
        const cost = costs[i] + distance(vertices[i], vertices[j]) + 4;
        if (
          !visited.has(j) &&
          cost < costs[j] &&
          clear(vertices[i], vertices[j])
        ) {
          costs[j] = cost;
          parents[j] = i;
        }
      }
    }
    path = [b];
    for (let i = parents[1]; i >= 0; i = parents[i]) path.unshift(vertices[i]);
  }
  return [
    port(a, path[1]),
    ...path.slice(1, -1),
    port(b, path[path.length - 2]),
  ];
}
