"use client";
import { useId, useMemo, useRef, useState } from "react";
import { useAdmin } from "../admin/form";
import { LinkEditor, LinkAdminMenu } from "../admin/entities";
import { useMapLayout } from "./use-map-layout";
import { useMapViewport } from "./use-map-viewport";
import { HUB, route, type Point } from "./network-layout";
import { ScanFace } from "lucide-react";
import Link from "next/link";
import { platformIcon, platformLabel, displayHandle } from "@/app/lib/format";
import type { Graph, Link as RecordLink, Persona } from "@/app/types/api";
import { Source } from "../dashboard/activity";
import { Button } from "../ui/button";
import { EmptyState } from "../records";

type Props = { graph: Graph; links: RecordLink[]; personas: Persona[] };
const colors = {
  shared_pgp_key: "var(--edge-1)",
  signed_message: "var(--edge-2)",
  profile_cross_link: "var(--edge-3)",
  shared_onion_service: "var(--edge-4)",
  other: "var(--edge-5)",
};
const patterns = {
  shared_pgp_key: "12 3",
  signed_message: "8 3 2 3",
  profile_cross_link: undefined,
  shared_onion_service: "2 3",
  other: "6 3",
};
function curvedRoute(points: Point[]) {
  const commands = ["M" + points[0].x + " " + points[0].y];
  for (let i = 1; i < points.length - 1; i++) {
    const corner = points[i];
    const approach = (other: Point) => {
      const dx = other.x - corner.x,
        dy = other.y - corner.y;
      const t = Math.min(0.38, 28 / Math.max(1, Math.hypot(dx, dy)));
      return corner.x + dx * t + " " + (corner.y + dy * t);
    };
    commands.push(
      "L" + approach(points[i - 1]),
      "Q" + corner.x + " " + corner.y + " " + approach(points[i + 1]),
    );
  }
  const end = points[points.length - 1];
  return commands.join(" ") + " L" + end.x + " " + end.y;
}
export default function PersonaMap({ graph, links, personas }: Props) {
  const admin = useAdmin();
  const spokeMask = useId();
  const [table, setTable] = useState(
      () =>
        graph.nodes.length > 2 &&
        window.matchMedia("(max-width: 639px)").matches,
    ),
    [selected, select] = useState<string | null>(null);
  const { viewport, width, scale, zoom, fitMap } = useMapViewport(
    table,
    graph.nodes.length,
  );
  const nodes = [...graph.nodes].sort((a, b) => a.id.localeCompare(b.id));
  const points = useMapLayout(graph);
  const [hover, setHover] = useState<string | null>(null);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const node = nodes.find((n) => n.id === selected),
    person = personas.find((n) => n.id === selected);
  const edges = useMemo(() => {
    const grouped = Map.groupBy(graph.edges, (e) =>
      JSON.stringify([[e.source, e.target].sort(), e.kind, e.fingerprint]),
    );
    return [...grouped].map(([id, items]) => {
      const e = items[0],
        records = items.map((item) => ({
          ...item,
          record: links.find((l) => l.id === item.link_id),
        }));
      const label = e.fingerprint
        ? "Shared key · " + e.fingerprint.slice(-8)
        : items.length > 1
          ? items.length + " evidence links"
          : (e.link_type ?? "link").replaceAll("_", " ");
      const mixed = items.some((item) => item.link_type !== e.link_type);
      return {
        ...e,
        mixed,
        id,
        label,
        records,
        color:
          !mixed && e.link_type ? colors[e.link_type] : "var(--foreground)",
      };
    });
  }, [graph.edges, links]);
  const [choices, setChoices] = useState<string[]>([]);
  const edge = edges.find((e) => e.id === selected);
  const routes = useMemo(() => {
    const all = [
      ...edges,
      ...graph.nodes
        .filter((n) => n.attributed)
        .map((n) => ({
          id: "spoke-" + n.id,
          source: HUB,
          target: n.id,
          fingerprint: null,
        })),
    ];
    return new Map(
      all.map((e) => {
        const path = route(points, e.source, e.target, e.fingerprint ? 28 : 0);
        const longest = path
          .slice(1)
          .map((b, i) => ({
            a: path[i],
            b,
            length: Math.hypot(path[i].x - b.x, path[i].y - b.y),
          }))
          .sort((a, b) => b.length - a.length)[0];
        return [
          e.id,
          {
            path: curvedRoute(path),
            x: (longest.a.x + longest.b.x) / 2,
            y: (longest.a.y + longest.b.y) / 2,
          },
        ];
      }),
    );
  }, [points, edges, graph.nodes]);
  const neighbors = new Set([
    hover,
    ...edges
      .filter((e) => e.source === hover || e.target === hover)
      .flatMap((e) => [e.source, e.target]),
  ]);
  const coords = [...points.values()];
  const left = Math.min(...coords.map((p) => p.x)) - 105,
    top = Math.min(...coords.map((p) => p.y)) - 46;
  const totalWidth = Math.max(...coords.map((p) => p.x)) + 105 - left,
    totalHeight = Math.max(...coords.map((p) => p.y)) + 46 - top;
  const fit =
    width < 640 && nodes.length > 2
      ? 1
      : Math.max(
          nodes.length > 8 ? 0.67 : 0.82,
          Math.min(1.15, width / totalWidth, 510 / totalHeight),
        );
  const edgeName = (id: string) => {
    const endpoint = nodes.find((n) => n.id === id);
    return endpoint
      ? displayHandle(endpoint.label) + " · " + platformLabel(endpoint.platform)
      : id;
  };
  const hubLines = graph.actor.name.match(/.{1,19}(?:\s|$)|.{1,19}/g) ?? [
    graph.actor.name,
  ];
  return (
    <section
      aria-label="Persona map"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          select(null);
          setChoices([]);
        }
      }}
      className={`relative overflow-hidden rounded-lg border ${(node || edge) && !table ? "xl:grid xl:grid-cols-[minmax(0,1fr)_18rem]" : ""}`}
    >
      <header className="col-span-full flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="font-semibold">Persona map</h2>
          <p className="text-xs text-muted-foreground">
            {nodes.length} {nodes.length === 1 ? "persona" : "personas"} ·{" "}
            {edges.length} {edges.length === 1 ? "connection" : "connections"}
            {edges.some((e) => e.records.length > 1) &&
              " · " +
                graph.edges.filter((e) => e.kind === "link").length +
                " evidence links"}
          </p>
        </div>
        {!!nodes.length && <Button size="sm" variant="outline" onClick={() => setTable(!table)}>
          {table ? "View as map" : "View as table"}
        </Button>}
      </header>
      {!nodes.length ? (
        <EmptyState level={2} title="No personas recorded" />
      ) : table ? (
        <div className="max-h-96 overflow-auto border-y p-3">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th>Persona or connection</th>
                <th>Record type</th>
              </tr>
            </thead>
            <tbody>
              {nodes.map((n) => (
                <tr key={n.id}>
                  <td>
                    <button
                      className="py-2 font-mono underline"
                      onClick={() => select(n.id)}
                    >
                      {displayHandle(n.label)}
                    </button>
                  </td>
                  <td>
                    {platformLabel(n.platform)} ·{" "}
                    {n.attributed ? "Attributed" : "Candidate"}
                  </td>
                </tr>
              ))}
              {edges.map((e) => (
                <tr key={e.id}>
                  <td>
                    <button
                      className="py-2 underline"
                      onClick={() => select(e.id)}
                    >
                      {edgeName(e.source)} ↔ {edgeName(e.target)}
                    </button>
                  </td>
                  <td>{e.label}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="paper-grid relative flex min-w-0 flex-col border-y bg-muted/25">
          <div
            ref={viewport}
            className="max-h-[32rem] overflow-auto cursor-grab overscroll-contain active:cursor-grabbing"
            onPointerDown={(e) => {
              if (
                e.pointerType === "mouse" &&
                !(e.target as Element).closest("[role=button]")
              ) {
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = {
                  x: e.clientX,
                  y: e.clientY,
                  left: e.currentTarget.scrollLeft,
                  top: e.currentTarget.scrollTop,
                };
              }
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d)
                e.currentTarget.scrollTo(
                  d.left + d.x - e.clientX,
                  d.top + d.y - e.clientY,
                );
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
          >
            <svg
              className="mx-auto block max-w-none"
              style={{
                width: totalWidth * scale * fit,
                height: totalHeight * scale * fit,
              }}
              aria-label="Persona relationship diagram"
              viewBox={`${left} ${top} ${totalWidth} ${totalHeight}`}
            >
              <defs>
                <mask
                  id={spokeMask}
                  maskUnits="userSpaceOnUse"
                  x={left}
                  y={top}
                  width={totalWidth}
                  height={totalHeight}
                >
                  <rect
                    x={left}
                    y={top}
                    width={totalWidth}
                    height={totalHeight}
                    fill="white"
                  />
                  {edges
                    .filter((e) => e.fingerprint || e.records.length > 1)
                    .map((e) => {
                      const { x, y } = routes.get(e.id)!;
                      const width = e.fingerprint ? 84 : 36;
                      return (
                        <rect
                          key={e.id}
                          x={x - width / 2}
                          y={y - 15}
                          width={width}
                          height={30}
                          rx={10}
                          fill="black"
                        />
                      );
                    })}
                </mask>
              </defs>
              <g mask={`url(#${spokeMask})`}>
                {nodes
                  .filter((n) => n.attributed)
                  .map((n) => (
                    <path
                      key={n.id}
                      data-spoke={n.id}
                      d={routes.get("spoke-" + n.id)!.path}
                      fill="none"
                      stroke="var(--muted-foreground)"
                      opacity={hover === n.id ? 1 : 0.92}
                      strokeWidth={hover === n.id ? 2 : 1}
                      strokeDasharray="1 4"
                      strokeLinecap="round"
                    />
                  ))}
              </g>
              <g aria-label={"Actor " + graph.actor.name} data-node={HUB}>
                <title>{graph.actor.name}</title>
                <rect
                  x="-89"
                  y="-25"
                  width="178"
                  height="50"
                  rx="12"
                  fill="var(--primary)"
                />
                <ScanFace
                  x="-75"
                  y="-10"
                  width="20"
                  height="20"
                  color="var(--primary-foreground)"
                />
                <text
                  x="-46"
                  y={hubLines.length > 1 ? -11 : -5}
                  className="fill-primary-foreground text-[10px] tracking-widest"
                >
                  ACTOR
                </text>
                <text
                  x="-46"
                  y={hubLines.length > 1 ? 4 : 12}
                  className="fill-primary-foreground text-[13px] font-semibold"
                >
                  <tspan
                    textLength={
                      hubLines[0].trim().length >= 17 ? 124 : undefined
                    }
                    lengthAdjust="spacingAndGlyphs"
                  >
                    {hubLines[0].trim()}
                  </tspan>
                  {hubLines.length > 1 && (
                    <tspan
                      x="-46"
                      dy="14"
                      textLength={
                        hubLines[1].trim().length >= 17 ? 124 : undefined
                      }
                      lengthAdjust="spacingAndGlyphs"
                    >
                      {hubLines[1].trim()}
                      {hubLines.length > 2 ? "…" : ""}
                    </tspan>
                  )}
                </text>
              </g>
              {edges.map((e) => {
                const { path, x, y } = routes.get(e.id)!;
                const incident = e.source === hover || e.target === hover;
                const stroke =
                  hover && !incident ? "var(--muted-foreground)" : e.color;
                return (
                  <g
                    key={e.id}
                    role="button"
                    aria-label={
                      e.label +
                      " between " +
                      edgeName(e.source) +
                      " and " +
                      edgeName(e.target)
                    }
                    tabIndex={0}
                    style={{ outline: "none" }}
                    className="cursor-pointer focus-visible:[&>path:nth-child(2)]:stroke-[5]"
                    onClick={(event) => {
                      setChoices([]);
                      if (
                        event.detail === 0 ||
                        (event.target as Element).closest("[data-edge-label]")
                      ) {
                        select(e.id);
                        return;
                      }
                      const svg = event.currentTarget.ownerSVGElement!;
                      const matrix = svg.getScreenCTM()!;
                      const point = new DOMPoint(
                        event.clientX,
                        event.clientY,
                      ).matrixTransform(matrix.inverse());
                      const ctx = document
                        .createElement("canvas")
                        .getContext("2d")!;
                      const candidates = edges
                        .flatMap((item) => {
                          const shape = new Path2D(routes.get(item.id)!.path);
                          let low = 0,
                            high = 18;
                          ctx.lineWidth = high;
                          if (!ctx.isPointInStroke(shape, point.x, point.y))
                            return [];
                          for (let i = 0; i < 9; i++) {
                            ctx.lineWidth = (low + high) / 2;
                            if (ctx.isPointInStroke(shape, point.x, point.y))
                              high = ctx.lineWidth;
                            else low = ctx.lineWidth;
                          }
                          return [
                            { id: item.id, distance: (high * matrix.a) / 2 },
                          ];
                        })
                        .sort((a, b) => a.distance - b.distance);
                      const tied = candidates.filter(
                        // Mouse clicks may be rounded to an integer CSS pixel.
                        (c) =>
                          c.distance <= 1.4 ||
                          c.distance - candidates[0].distance < 0.45,
                      );
                      if (tied.length > 1) {
                        select(null);
                        setChoices(tied.map((c) => c.id));
                      } else select(tied[0]?.id ?? e.id);
                    }}
                    onKeyDown={(k) => {
                      if (k.key === "Enter" || k.key === " ") {
                        k.preventDefault();
                        select(e.id);
                      }
                    }}
                  >
                    <path
                      d={path}
                      fill="none"
                      stroke="transparent"
                      strokeWidth="18"
                    />
                    <path
                      d={path}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={
                        selected === e.id ? 4 : incident ? 3 : hover ? 1.25 : 2
                      }
                      strokeDasharray={
                        e.mixed
                          ? "10 3 2 3"
                          : e.link_type
                            ? patterns[e.link_type]
                            : "5 4"
                      }
                    />
                    {(e.fingerprint || e.records.length > 1) && (
                      <g data-edge-label="" transform={`translate(${x} ${y})`}>
                        <rect
                          x={e.fingerprint ? -36 : -12}
                          y="-10"
                          width={e.fingerprint ? 72 : 24}
                          height="20"
                          rx="10"
                          fill="var(--card)"
                          stroke={stroke}
                        />
                        <text
                          textAnchor="middle"
                          y="4"
                          className="fill-foreground font-mono text-[12px]"
                        >
                          {e.fingerprint?.slice(-8) ?? e.records.length}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
              {nodes.map((n) => {
                const p = points.get(n.id)!,
                  Icon = platformIcon(n.platform),
                  handle = displayHandle(n.label);
                return (
                  <g
                    key={n.id}
                    data-node={n.id}
                    onMouseEnter={() => setHover(n.id)}
                    onMouseLeave={() => setHover(null)}
                    onFocus={() => setHover(n.id)}
                    onBlur={() => setHover(null)}
                    opacity={!hover || neighbors.has(n.id) ? 1 : 0.35}
                    role="button"
                    tabIndex={0}
                    aria-label={"Inspect " + edgeName(n.id)}
                    onClick={() => select(n.id)}
                    onKeyDown={(k) => {
                      if (k.key === "Enter" || k.key === " ") {
                        k.preventDefault();
                        select(n.id);
                      }
                    }}
                    transform={"translate(" + p.x + " " + p.y + ")"}
                    className="cursor-pointer"
                  >
                    <title>{edgeName(n.id)}</title>
                    <rect
                      x="-89"
                      y="-25"
                      width="178"
                      height="50"
                      rx="6"
                      fill="var(--card)"
                      stroke={
                        selected === n.id
                          ? "var(--primary)"
                          : "var(--muted-foreground)"
                      }
                      strokeDasharray={n.attributed ? undefined : "5 3"}
                    />
                    <circle cx="-69" cy="0" r="15" fill="var(--muted)" />
                    <Icon x="-78" y="-10" width="18" height="18" />
                    <text
                      x="-50"
                      y="-3"
                      className="fill-foreground font-mono text-[12px]"
                    >
                      {handle.length > 18 ? handle.slice(0, 17) + "…" : handle}
                    </text>
                    <text
                      x="-50"
                      y="13"
                      className="fill-muted-foreground text-[12px]"
                    >
                      {platformLabel(n.platform).length > 22
                        ? platformLabel(n.platform).slice(0, 21) + "…"
                        : platformLabel(n.platform)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
          <div className="mt-auto flex justify-end border-t bg-card">
            <Button
              size="sm"
              variant="ghost"
              aria-label="Zoom out"
              disabled={scale <= 0.5}
              onClick={() => zoom(0.8)}
            >
              −
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Zoom in"
              disabled={scale >= 5}
              onClick={() => zoom(1.25)}
            >
              +
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Fit map"
              onClick={fitMap}
            >
              Fit
            </Button>
          </div>
        </div>
      )}
      {choices.length > 1 && (
        <div
          role="group"
          aria-label="Crossing relationships"
          className="space-y-2 border-t p-3"
        >
          <p>Choose a relationship at this crossing</p>
          {edges
            .filter((e) => choices.includes(e.id))
            .map((e) => (
              <Button
                key={e.id}
                variant="outline"
                onClick={() => {
                  select(e.id);
                  setChoices([]);
                }}
              >
                {e.label} between {edgeName(e.source)} and {edgeName(e.target)}
              </Button>
            ))}
        </div>
      )}
      {(node || edge) && (
        <aside
          aria-label="Selected record"
          className="relative z-10 max-h-[34rem] overflow-auto space-y-2 border bg-card p-4 text-sm"
        >
          <button
            className="float-right underline"
            onClick={() => select(null)}
          >
            Close
          </button>
          {node ? (
            <>
              <h3 className="font-mono font-semibold wrap-anywhere">
                {displayHandle(node.label)}
              </h3>
              <p>
                {platformLabel(node.platform)} ·{" "}
                {node.attributed ? "Attributed" : "Candidate"}
              </p>
              {person?.notes && <p className="max-w-[80ch] whitespace-pre-wrap wrap-anywhere">{person.notes}</p>}
              <Link className="underline" href={"/personas/" + node.id}>
                Open persona →
              </Link>
              {admin && (
                <div>
                  <LinkEditor
                    personaId={node.id}
                    title="Add link from this persona"
                  />
                </div>
              )}
            </>
          ) : (
            edge && (
              <>
                <h3 className="font-semibold">{edge.label}</h3>
                <p>
                  {edgeName(edge.source)} ↔ {edgeName(edge.target)}
                </p>
                {edge.records
                  .filter((item) => item.kind === "link")
                  .map((item, i) => (
                    <div
                      key={item.link_id ?? i}
                      className="grid min-w-0 gap-1.5 border-t pt-3"
                    >
                      <strong className="text-xs">
                        {item.link_type?.replaceAll("_", " ")}
                      </strong>
                      <p className="max-w-[80ch] whitespace-pre-wrap">{item.rationale ?? item.record?.rationale}</p>
                      <Source
                        url={
                          item.evidence_url ?? item.record?.evidence_url ?? null
                        }
                      />
                      {admin && item.record && (
                        <div className="flex flex-wrap gap-1">
                          <LinkAdminMenu link={item.record} />
                        </div>
                      )}
                    </div>
                  ))}
                {edge.fingerprint && (
                  <code className="break-all">{edge.fingerprint}</code>
                )}
              </>
            )
          )}
        </aside>
      )}
      <footer className="col-span-full flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <i
            aria-hidden
            className="w-6 border-t-2 border-dotted border-current"
          />
          Attributed to actor
        </span>
        {nodes.some((n) => !n.attributed) && (
          <span className="inline-flex items-center gap-1">
            <i
              aria-hidden
              className="h-2 w-3 rounded-sm border border-dashed border-current"
            />
            Candidate
          </span>
        )}
        {[
          ...new Set(
            edges.map((e) =>
              e.mixed
                ? ("mixed evidence" as const)
                : (e.link_type ?? "shared key"),
            ),
          ),
        ].map((t) => (
          <span key={t}>
            <svg
              aria-hidden
              className="inline-block align-middle"
              width="30"
              height="8"
            >
              <path
                d="M0 4H30"
                strokeWidth="2"
                stroke={
                  t === "shared key" || t === "mixed evidence"
                    ? "var(--foreground)"
                    : colors[t]
                }
                strokeDasharray={
                  t === "mixed evidence"
                    ? "10 3 2 3"
                    : t === "shared key"
                      ? "5 4"
                      : patterns[t]
                }
              />
            </svg>{" "}
            {t.replaceAll("_", " ")}
          </span>
        ))}
        {!edges.length && nodes.length > 0 && (
          <span>No recorded evidence links</span>
        )}
      </footer>
    </section>
  );
}
