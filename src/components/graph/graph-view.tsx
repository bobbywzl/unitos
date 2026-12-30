"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import ReactFlow, {
  Controls,
  EdgeLabelRenderer,
  Handle,
  Position,
  ReactFlowProvider,
  getViewportForBounds,
  useNodesState,
  useReactFlow,
  useViewport,
  type Edge as FlowEdge,
  type EdgeProps,
  type Node as FlowNode,
  type NodeProps,
} from "reactflow";
import "reactflow/dist/style.css";
import type { GraphEdge, GraphNode } from "@/lib/types";
import { FilmIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import type { LinkSelection } from "@/components/graph/link-panel";
import { freePlace, gridLayout, gridShape, TILE_HEIGHT, TILE_WIDTH, type Point } from "@/lib/graph/layout";
import { clearPlaces, readPlaces, readStructure, writePlaces, writeStructure } from "@/lib/graph/places";
import { GROUP_HEAD, GROUP_PAD, normalizeGroups, structureLayout, type GraphGroup, type GraphStructure } from "@/lib/graph/structure";
import { onShapeRequest, pushGraphUndo, requestShape, type GraphShape } from "@/lib/graph/undo";
import type { SharedShape } from "@/lib/graph/shared-shape";
import {
  keepOwnPlaces,
  onShapeSaved,
  readShapeStamp,
  sameShape,
  saveSharedShape,
  shapeSaving,
  writeShapeStamp,
} from "@/lib/graph/shared-sync";
import { useCollab } from "@/components/collab/collab-context";
import { PersonBadge } from "@/components/collab/person-badge";

// The graph (SPEC.md §13): every document of the project as a node on a
// pan/zoom canvas, the links between two documents as one curve. The nodes
// stand on an even grid (lib/graph/layout.ts), arranged again whenever the
// links change, until the reader drags one: from then on every node keeps
// its place (lib/graph/places.ts) and Arrange puts the grid back. A command
// in the assistant's box gives the graph another structure, a tree or groups
// (lib/graph/structure.ts): the nodes slide to it, and a group draws as a
// soft region with its name. Every change of the nodes' places leaves a step
// for Undo (lib/graph/undo.ts). The project's people share one shape
// (lib/graph/shared-shape.ts): an editor's move, Arrange, or structure is
// saved, and every open graph of the project slides to it; a notice names
// the collaborator. A curve with a link a collaborator changed while the
// account was away carries the collaborator's badge. A
// generated document draws as a cloud. Each node drags by any point of it. A pair's links are one solid curve: the more links, the
// thicker and deeper. A pair's recommended links are one dotted curve beside
// it, with their count on it. The key at the foot says so. A click on a node
// or on a curve opens its links in the links panel
// (link-panel.tsx), never the document. ⇧-click, or a click while the Stitch
// box is picking, picks the document for Stitch instead (SPEC.md §22): a
// picked node draws a clay ring. While the panel asks which document to link
// to, a click on a node answers.

// Deterministic pseudo-random in [-1, 1] from a string: the same project
// always lays out and bows the same way.
function seeded(id: string, salt: number): number {
  let h = salt;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return ((h % 1000) / 999) * 2 - 1;
}

// A generated document's node: a cloud.
const CLOUD_WIDTH = 264;
const CLOUD_HEIGHT = 145;
const CLOUD_PATH = "M 60 122 a 36 36 0 0 1 -10 -70 a 46 46 0 0 1 84 -22 a 38 38 0 0 1 64 24 a 34 34 0 0 1 -12 68 Z";
const FIT = { padding: 0.08, maxZoom: 1.25, minZoom: 0.2 };
// How long the nodes take to slide to new places: Arrange, a structure, Undo.
const ARRANGE_MS = 520;

// What the nodes and curves read: the hovered neighborhood and the panel's
// selection. It rides a context, never node or edge data: rebuilding the
// arrays on every hover replaces reactflow's elements, which can eat a click
// landing in the same frame.
const CanvasContext = createContext<{
  hoverId: string | null;
  litIds: Set<string> | null;
  selection: LinkSelection | null;
  linkFromId: string | null;
  /** A count pill stands in the label layer, outside its curve: it reports
      its own hover and click. */
  onHover: (edgeId: string | null) => void;
  onPair: (a: string, b: string) => void;
  /** Where each dotted curve's count pill stands, by the curve's id. */
  pills: Map<string, Point>;
}>({
  hoverId: null,
  litIds: null,
  selection: null,
  linkFromId: null,
  onHover: () => {},
  onPair: () => {},
  pills: new Map(),
});

type Box = { x: number; y: number; width: number; height: number };

// A pair draws up to three curves: `a|b` for the links readers made, `a|b|ai`
// for its AI links, `a|b|r` for its recommended links. They light together.
type CurveKind = "link" | "ai" | "recommended";
const CURVE_SUFFIX: Record<CurveKind, string> = { link: "", ai: "|ai", recommended: "|r" };
const pairOf = (edgeId: string) => {
  const suffix = [CURVE_SUFFIX.ai, CURVE_SUFFIX.recommended].find((s) => edgeId.endsWith(s));
  return suffix ? edgeId.slice(0, -suffix.length) : edgeId;
};

type DocumentNodeData = {
  title: string;
  hasVideo: boolean;
  generated: boolean;
  linkCount: number;
  active: boolean;
  picked: boolean; // picked for Stitch (SPEC.md §22)
};

/** One curve: the pair's links a reader made, its AI links, or its
    recommended links. `kinds`: every curve the pair draws, so each bows to
    its own place. */
type LinkEdgeData = {
  count: number;
  kind: CurveKind;
  kinds: CurveKind[];
  /** The collaborator who changed one of the curve's links while the account was away. */
  awayBy?: string;
};

function DocumentNode({ id, data }: NodeProps<DocumentNodeData>) {
  const t = useT();
  const { litIds, selection, linkFromId } = useContext(CanvasContext);
  const dim = litIds !== null && !litIds.has(id) && !data.picked;
  const selected =
    selection !== null && ("nodeId" in selection ? selection.nodeId === id : selection.a === id || selection.b === id);
  const handle = "!pointer-events-none !top-1/2 !h-1 !w-1 !border-0 !opacity-0";
  const lit = selected || linkFromId === id;
  const count =
    data.linkCount === 0
      ? null
      : data.linkCount === 1
        ? t("panes.graphLinksOne")
        : t("panes.graphLinks", { n: data.linkCount });
  if (data.generated) {
    // A generated document (SPEC.md §22): a cloud, so it reads apart from
    // the documents the reader added.
    return (
      <div
        data-graph-node={id}
        data-graph-generated
        className="relative flex cursor-grab items-center justify-center transition-[opacity,transform] duration-200 select-none hover:-translate-y-0.5 active:cursor-grabbing"
        style={{ width: CLOUD_WIDTH, height: CLOUD_HEIGHT, opacity: dim ? 0.3 : 1 }}
      >
        <svg
          width={CLOUD_WIDTH}
          height={CLOUD_HEIGHT}
          viewBox="0 0 240 132"
          aria-hidden
          className="absolute inset-0 overflow-visible drop-shadow-[0_3px_10px_rgba(60,40,20,0.14)]"
        >
          <path
            d={CLOUD_PATH}
            fill="var(--card)"
            stroke={lit || data.picked ? "var(--clay)" : data.active ? "var(--clay-300)" : "var(--sand-300)"}
            strokeWidth={data.picked ? 4 : lit || data.active ? 2.5 : 1.5}
            strokeLinejoin="round"
          />
        </svg>
        <Handle type="source" position={Position.Top} className={handle} />
        <Handle type="target" position={Position.Top} className={handle} />
        <span className="relative mt-9 flex w-[168px] flex-col items-center gap-0.5 text-center">
          <span className="line-clamp-3 text-[12.5px] leading-snug font-semibold break-words text-ink">{data.title}</span>
          {count && <span className="text-[11px] text-sand-500">{count}</span>}
        </span>
      </div>
    );
  }
  return (
    <div
      data-graph-node={id}
      className={`flex cursor-grab flex-col gap-1.5 rounded-[18px] border-2 bg-card p-3.5 shadow-soft transition-[opacity,box-shadow,border-color,transform] duration-200 select-none hover:-translate-y-0.5 hover:shadow-float active:cursor-grabbing ${
        lit ? "border-clay" : data.active ? "border-clay-300" : "border-transparent"
      } ${data.picked ? "ring-[3px] ring-clay ring-offset-2 ring-offset-paper" : ""}`}
      style={{
        width: TILE_WIDTH,
        minHeight: TILE_HEIGHT,
        opacity: dim ? 0.3 : 1,
      }}
    >
      <Handle type="source" position={Position.Top} className={handle} />
      <Handle type="target" position={Position.Top} className={handle} />
      <span className="line-clamp-3 text-[14.5px] leading-snug font-semibold break-words text-ink">{data.title}</span>
      <span className="mt-auto flex items-center gap-1.5 pt-1 text-[11.5px] text-sand-500">
        {data.hasVideo && <FilmIcon size={12} />}
        {count}
      </span>
    </div>
  );
}

// The color of a solid curve from the pair's link count, depth 0..1: one link
// a light line, eight or more the deepest. A link a reader made is the
// link's slate; an AI link is the assistant's clay (the kind colors).
function edgeTone(kind: CurveKind, depth: number): string {
  const light = Math.round((1 - depth) * 100);
  return kind === "link"
    ? `color-mix(in srgb, ${SLATE_LIGHT} ${light}%, ${SLATE_DEEP})`
    : `color-mix(in srgb, var(--clay-400) ${light}%, var(--clay-900))`;
}
const SLATE_LIGHT = "color-mix(in srgb, var(--kind-link) 70%, var(--paper))";
const SLATE_DEEP = "color-mix(in srgb, var(--kind-link) 55%, var(--ink))";
/** The clay of a dotted curve and of its count pill. */
const DOTTED_CLAY = "var(--clay-500)";

// A dotted curve: round dots, the same at any count. The count is the pill.
const DOTS = "0.01 7";

// One curve between two documents, from node center to node center (the
// nodes cover its ends), bowed to one side of the straight line. A solid
// curve is the pair's links and says how many by its width: slate for the
// links a reader made, clay for the AI links. A dotted curve is the pair's
// recommended links and carries their count on a pill at its middle. A loop (source === target, SPEC.md §13) is the links inside one
// document: the curve rises over the node's top and returns.
const LOOP_HEIGHT = 150;
const LOOP_HALF_WIDTH = 70;
/** How far up a loop its top stands. */
const LOOP_TOP = 0.75;

/** The shape of one curve between two node centers: the control point of
    its bow, across the line between the two nodes, and a loop's size. The
    curves of one pair each bow to their own place, so none covers another,
    and a loop stands outside the loops before it. */
function curveOf(
  pair: string,
  kind: CurveKind,
  kinds: CurveKind[],
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
): { controlX: number; controlY: number; loopHeight: number; loopHalf: number } {
  const side = seeded(pair, 3) < 0 ? -1 : 1;
  const solids = kinds.filter((k) => k !== "recommended").length;
  const bow =
    kinds.length < 2
      ? seeded(pair, 3) * 34
      : kind === "recommended"
        ? -side * (solids > 1 ? 58 : 46)
        : solids < 2
          ? side * 16
          : kind === "link"
            ? side * 36
            : kinds.length > 2
              ? -side * 6
              : -side * 36;
  const dx = targetX - sourceX;
  const dy = targetY - sourceY;
  const length = Math.hypot(dx, dy) || 1;
  const loopScale = 1 + kinds.indexOf(kind) * (kinds.length > 2 ? 0.3 : 0.4);
  return {
    controlX: (sourceX + targetX) / 2 + (-dy / length) * bow,
    controlY: (sourceY + targetY) / 2 + (dx / length) * bow,
    loopHeight: LOOP_HEIGHT * loopScale,
    loopHalf: LOOP_HALF_WIDTH * loopScale,
  };
}

/** The point of a curve at `u`, 0 at its source and 1 at its target. */
function pointAt(u: number, sx: number, sy: number, cx: number, cy: number, tx: number, ty: number): Point {
  return {
    x: (1 - u) * (1 - u) * sx + 2 * u * (1 - u) * cx + u * u * tx,
    y: (1 - u) * (1 - u) * sy + 2 * u * (1 - u) * cy + u * u * ty,
  };
}

// The room a count pill keeps from a node and from another pill, and the
// points of the curve it tries: the middle first, then further out to each
// side.
const PILL_ROOM = 14;
const PILL_APART = 26;
const PILL_STEPS = [0.5, 0.44, 0.56, 0.38, 0.62, 0.32, 0.68, 0.26, 0.74, 0.2, 0.8, 0.14, 0.86];

/** Where each dotted curve's count pill stands: the point of the curve
    nearest its middle that no node covers and no other pill stands on, so
    the number is always on a part of the curve the reader sees. */
function placePills(curves: FlowEdge<LinkEdgeData>[], boxes: Map<string, Box>): Map<string, Point> {
  const pills = new Map<string, Point>();
  const every = [...boxes.values()];
  const clear = (p: Point) =>
    !every.some(
      (b) =>
        p.x > b.x - PILL_ROOM &&
        p.x < b.x + b.width + PILL_ROOM &&
        p.y > b.y - PILL_ROOM &&
        p.y < b.y + b.height + PILL_ROOM,
    );
  const apart = (p: Point) => ![...pills.values()].some((q) => Math.hypot(p.x - q.x, p.y - q.y) < PILL_APART);
  for (const curve of curves) {
    if (curve.data?.kind !== "recommended") continue;
    const from = boxes.get(curve.source);
    const to = boxes.get(curve.target);
    if (!from || !to) continue;
    const sx = from.x + from.width / 2;
    const sy = from.y + from.height / 2;
    const tx = to.x + to.width / 2;
    const ty = to.y + to.height / 2;
    const shape = curveOf(pairOf(curve.id), "recommended", curve.data.kinds, sx, sy, tx, ty);
    if (curve.source === curve.target) {
      pills.set(curve.id, { x: sx, y: sy - shape.loopHeight * LOOP_TOP });
      continue;
    }
    const points = PILL_STEPS.map((u) => pointAt(u, sx, sy, shape.controlX, shape.controlY, tx, ty));
    pills.set(curve.id, points.find((p) => clear(p) && apart(p)) ?? points.find(clear) ?? points[0]);
  }
  return pills;
}
function LinkEdge({ id, source, target, sourceX, sourceY, targetX, targetY, data }: EdgeProps<LinkEdgeData>) {
  const t = useT();
  const { hoverId, litIds, selection, onHover, onPair, pills } = useContext(CanvasContext);
  const { people } = useCollab();
  const awayPerson = data?.awayBy ? people[data.awayBy] : undefined;
  const count = data?.count ?? 1;
  const kind = data?.kind ?? "link";
  const recommended = kind === "recommended";
  const pair = pairOf(id);
  const selected =
    selection !== null &&
    ("nodeId" in selection
      ? source === selection.nodeId || target === selection.nodeId
      : source === selection.a && target === selection.b);
  const lit = selected || (hoverId !== null && (pairOf(hoverId) === pair || source === hoverId || target === hoverId));
  const dim = !lit && (litIds !== null || hoverId !== null);
  const loop = source === target;
  const { controlX, controlY, loopHeight, loopHalf } = curveOf(pair, kind, data?.kinds ?? [kind], sourceX, sourceY, targetX, targetY);
  const mid =
    pills.get(id) ??
    (loop
      ? { x: sourceX, y: sourceY - loopHeight * LOOP_TOP }
      : pointAt(0.5, sourceX, sourceY, controlX, controlY, targetX, targetY));
  const midX = mid.x;
  const midY = mid.y;
  const path = loop
    ? `M ${sourceX} ${sourceY} C ${sourceX - loopHalf} ${sourceY - loopHeight}, ${sourceX + loopHalf} ${sourceY - loopHeight}, ${sourceX} ${sourceY}`
    : `M ${sourceX} ${sourceY} Q ${controlX} ${controlY} ${targetX} ${targetY}`;
  const depth = Math.min(1, Math.max(0, count - 1) / 7);
  const width = recommended ? 2.4 + (lit ? 0.6 : 0) : 2.2 + depth * 5 + (lit ? 0.8 : 0);
  const tip = recommended
    ? count === 1
      ? t("panes.graphRecommendedOne")
      : t("panes.graphRecommended", { n: count })
    : "";
  return (
    <g
      data-graph-edge={id}
      data-graph-edge-kind={kind}
      style={{
        opacity: dim ? 0.12 : 1,
        transition: "opacity 0.2s ease",
        cursor: "pointer",
      }}
    >
      <path
        d={path}
        fill="none"
        stroke={recommended ? (lit ? "var(--clay)" : DOTTED_CLAY) : edgeTone(kind, lit ? Math.max(depth, 0.5) : depth)}
        strokeLinecap="round"
        strokeDasharray={recommended ? DOTS : undefined}
        style={{
          strokeWidth: width,
          transition: "stroke-width 0.2s ease, stroke 0.2s ease",
        }}
      />
      {/* A wide invisible twin, so the curve is easy to press. */}
      <path d={path} fill="none" stroke="transparent" strokeWidth={24} className="react-flow__edge-interaction" />
      {recommended && (
        // How many recommended links the pair holds, on a pill at the dotted
        // curve's middle, in the label layer: over every curve. Its tooltip
        // says what the number counts.
        <EdgeLabelRenderer>
          <button
            type="button"
            data-graph-count={id}
            data-tip={tip}
            aria-label={tip}
            onClick={() => onPair(source, target)}
            onMouseEnter={() => onHover(id)}
            onMouseLeave={() => onHover(null)}
            className={`nodrag nopan absolute flex h-[19px] min-w-[19px] items-center justify-center rounded-full border border-dotted px-1 text-[10.5px] leading-none font-semibold tabular-nums transition-[opacity,background-color,color] duration-200 ${
              lit ? "border-clay bg-clay text-clay-fg" : "border-clay-500 bg-paper text-clay-700"
            }`}
            style={{
              transform: `translate(-50%, -50%) translate(${midX}px, ${midY}px)`,
              opacity: dim ? 0.12 : 1,
              pointerEvents: "all",
            }}
          >
            {count}
          </button>
        </EdgeLabelRenderer>
      )}
      {awayPerson && (
        // A collaborator changed a link of this curve while the account was
        // away: the collaborator's badge on the curve, beside the count.
        <EdgeLabelRenderer>
          <button
            type="button"
            data-graph-away={id}
            aria-label={awayPerson.name}
            onClick={() => onPair(source, target)}
            onMouseEnter={() => onHover(id)}
            onMouseLeave={() => onHover(null)}
            className="nodrag nopan absolute flex rounded-full bg-paper p-[2px] shadow-soft transition-opacity duration-200"
            style={{
              transform: `translate(-50%, -50%) translate(${midX + (recommended ? 22 : 0)}px, ${midY}px)`,
              opacity: dim ? 0.12 : 1,
              pointerEvents: "all",
            }}
          >
            <PersonBadge person={awayPerson} size={16} />
          </button>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}

// The key at the foot of the canvas: what a slate curve, a clay curve, a
// dotted curve, and the number on a dotted curve mean.
function GraphKey() {
  const t = useT();
  return (
    <div
      data-graph-key
      className="pointer-events-none absolute right-16 bottom-4 z-10 flex items-center gap-4 rounded-full bg-sand-100/90 px-3.5 py-1.5 text-[11.5px] text-sand-700 shadow-soft max-md:hidden"
    >
      <span className="flex items-center gap-1.5">
        <svg width="30" height="8" aria-hidden>
          <path d="M 2 4 H 28" stroke="var(--kind-link)" strokeWidth="3" strokeLinecap="round" />
        </svg>
        {t("panes.graphKeyLink")}
      </span>
      <span className="flex items-center gap-1.5">
        <svg width="30" height="8" aria-hidden>
          <path d="M 2 4 H 28" stroke="var(--clay-600)" strokeWidth="3" strokeLinecap="round" />
        </svg>
        {t("panes.graphKeyAi")}
      </span>
      <span className="flex items-center gap-1.5">
        <svg width="30" height="8" aria-hidden>
          <path
            d="M 2 4 H 28"
            stroke={DOTTED_CLAY}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeDasharray={DOTS}
          />
        </svg>
        <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-full border border-dotted border-clay-500 bg-paper px-1 text-[10px] font-semibold text-clay-700">
          2
        </span>
        {t("panes.graphKeyRecommended")}
      </span>
    </div>
  );
}

// The groups of a groups structure: one soft region behind each group's
// nodes, with the group's name at its top. A region is the box around the
// group's nodes where they stand now, so it follows a slide and a dragged
// node. The nodes no group names draw no region. Under the curves and the
// nodes, and no pointer reaches it.
function GroupRegions({ groups, nodes }: { groups: GraphGroup[]; nodes: FlowNode<DocumentNodeData>[] }) {
  const { x, y, zoom } = useViewport();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // The name reads at one size on the screen until the graph is far away.
  const nameSize = 14 / Math.min(1, Math.max(zoom, 0.4));
  return (
    <div data-graph-groups className="pointer-events-none absolute inset-0 overflow-hidden" style={{ zIndex: -1 }}>
      <div className="absolute top-0 left-0" style={{ transform: `translate(${x}px, ${y}px) scale(${zoom})`, transformOrigin: "0 0" }}>
        {groups.map((group, i) => {
          if (!group.name) return null;
          let x0 = Infinity;
          let y0 = Infinity;
          let x1 = -Infinity;
          let y1 = -Infinity;
          for (const id of group.ids) {
            const n = byId.get(id);
            if (!n) continue;
            x0 = Math.min(x0, n.position.x);
            y0 = Math.min(y0, n.position.y);
            x1 = Math.max(x1, n.position.x + (n.width ?? (n.data.generated ? CLOUD_WIDTH : TILE_WIDTH)));
            y1 = Math.max(y1, n.position.y + (n.height ?? (n.data.generated ? CLOUD_HEIGHT : TILE_HEIGHT)));
          }
          if (x1 <= x0) return null;
          return (
            <div
              key={`${i}|${group.name}`}
              data-graph-group={group.name}
              className="absolute rounded-[44px] border border-sand-300/70 bg-sand-100/60"
              style={{
                left: x0 - GROUP_PAD,
                top: y0 - GROUP_PAD - GROUP_HEAD,
                width: x1 - x0 + GROUP_PAD * 2,
                height: y1 - y0 + GROUP_PAD * 2 + GROUP_HEAD,
              }}
            >
              <span
                className="absolute top-3.5 right-7 left-7 truncate leading-tight font-semibold text-sand-600"
                style={{ fontSize: nameSize }}
              >
                {group.name}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const nodeTypes = { document: DocumentNode };
const edgeTypes = { link: LinkEdge };

// The places the reader gave the nodes, per project: null while the reader
// has moved no node of that project, so the grid arranges itself.
const placed = new Map<string, Map<string, Point> | null>();
function placesOf(notebookId: string): Map<string, Point> | null {
  if (!placed.has(notebookId)) placed.set(notebookId, readPlaces(notebookId));
  return placed.get(notebookId) ?? null;
}

function GraphCanvas({
  notebookId,
  activeDocumentId,
  nodes,
  edges,
  selection,
  onSelect,
  linkFromId = null,
  onLinkTo,
  selectedIds,
  picking = false,
  onToggleSelect,
  onOpenNode,
  shared = null,
  awayLinks,
}: {
  /** The shape the project's people share; null = none shared yet. */
  shared?: SharedShape | null;
  /** The links collaborators changed while the account was away: link id, then the collaborator's id. */
  awayLinks?: Record<string, string>;
  notebookId: string;
  activeDocumentId: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** A double-click on a node opens its document. */
  onOpenNode?: (documentId: string) => void;
  /** What the links panel shows; null = the panel is closed. */
  selection: LinkSelection | null;
  onSelect: (selection: LinkSelection | null) => void;
  /** The document the panel is adding a link from: a click on another node
      makes the link. */
  linkFromId?: string | null;
  onLinkTo?: (documentId: string) => void;
  // The documents picked for Stitch (SPEC.md §22), and the toggle a click
  // runs in place of opening the panel: while picking, every click;
  // otherwise a ⇧-click or a ⌘/Ctrl-click.
  selectedIds?: Set<string>;
  picking?: boolean;
  onToggleSelect?: (documentId: string) => void;
}) {
  const t = useT();
  const { canEdit, myId, people } = useCollab();
  const flow = useReactFlow();
  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<DocumentNodeData>([]);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  // The canvas's shape when the graph opened: the layout fills it.
  const [aspect, setAspect] = useState<number | null>(null);
  useEffect(() => {
    const el = wrapRef.current;
    if (el && el.clientHeight > 0) setAspect(el.clientWidth / el.clientHeight);
    else setAspect(1.6);
  }, []);

  const { adjacency, made } = useMemo(() => {
    const adjacency = new Map<string, Set<string>>();
    // The links alone: the count a node shows.
    const made = new Map<string, number>();
    for (const e of edges) {
      made.set(e.a, (made.get(e.a) ?? 0) + e.accepted);
      if (!adjacency.has(e.a)) adjacency.set(e.a, new Set());
      if (!adjacency.has(e.b)) adjacency.set(e.b, new Set());
      // A loop (a === b) is no neighbor of its own node and counts once.
      if (e.a === e.b) continue;
      made.set(e.b, (made.get(e.b) ?? 0) + e.accepted);
      adjacency.get(e.a)!.add(e.b);
      adjacency.get(e.b)!.add(e.a);
    }
    return { adjacency, made };
  }, [edges]);

  const layout = useMemo(() => (aspect === null ? null : gridLayout(nodes, edges, aspect)), [nodes, edges, aspect]);
  // The reader moved a node of this project: the nodes hold still, and
  // Arrange shows.
  const [moved, setMoved] = useState(() => placesOf(notebookId) !== null);

  // The lit neighborhood: the hovered node and its linked documents, or a
  // hovered curve's two ends; with nothing hovered, the panel's selection.
  const litIds = useMemo(() => {
    const lit = new Set<string>();
    const addNode = (id: string) => {
      lit.add(id);
      for (const n of adjacency.get(id) ?? []) lit.add(n);
    };
    if (hoverId?.includes("|")) for (const id of pairOf(hoverId).split("|")) lit.add(id);
    else if (hoverId) addNode(hoverId);
    else if (selection && "nodeId" in selection) addNode(selection.nodeId);
    else if (selection) {
      lit.add(selection.a);
      lit.add(selection.b);
    } else return null;
    return lit;
  }, [hoverId, selection, adjacency]);

  const fitted = useRef(false);
  useEffect(() => {
    if (!layout) return;
    const kept = placesOf(notebookId);
    if (kept) {
      // A document that joined after the reader arranged the graph takes a
      // free place; no other node moves.
      const columns = gridShape(nodes.length, aspect ?? 1.6).columns;
      let added = false;
      for (const n of nodes) {
        if (kept.has(n.id)) continue;
        kept.set(n.id, freePlace([...kept.values()], columns));
        added = true;
      }
      if (added) writePlaces(notebookId, kept);
    }
    const placeOf = (id: string) => kept?.get(id) ?? layout.get(id) ?? { x: 0, y: 0 };
    setFlowNodes(
      nodes.map(
        (n): FlowNode<DocumentNodeData> => ({
          id: n.id,
          type: "document",
          position: placeOf(n.id),
          data: {
            title: n.title,
            hasVideo: n.hasVideo,
            generated: n.generated,
            linkCount: made.get(n.id) ?? 0,
            active: n.id === activeDocumentId,
            picked: selectedIds?.has(n.id) ?? false,
          },
        }),
      ),
    );
    if (fitted.current) return;
    fitted.current = true;
    // The nodes are set after mount: fit once they are measured.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        try {
          flow.fitView(FIT);
        } catch {
          /* non-critical */
        }
      }),
    );
  }, [nodes, made, layout, aspect, moved, activeDocumentId, selectedIds, notebookId, flow, setFlowNodes]);

  // A box opening or closing at the right changes the canvas's width: the
  // nodes are fitted again, so none stands under the box.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - width) < 40) return;
      width = el.clientWidth;
      // After reactflow has measured its own pane.
      window.setTimeout(() => {
        try {
          flow.fitView({ ...FIT, duration: 300 });
        } catch {
          /* non-critical */
        }
      }, 60);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [flow]);

  const flowEdges = useMemo<FlowEdge<LinkEdgeData>[]>(
    () =>
      edges.flatMap((e) => {
        const count: Record<CurveKind, number> = { link: e.accepted - e.ai, ai: e.ai, recommended: e.recommended };
        const kinds = (["link", "ai", "recommended"] as const).filter((k) => count[k] > 0);
        const awayBy = (kind: CurveKind): string | undefined => {
          if (!awayLinks) return undefined;
          const link = e.links.find(
            (l) => awayLinks[l.id] && (l.recommended ? "recommended" : l.ai ? "ai" : "link") === kind,
          );
          return link ? awayLinks[link.id] : undefined;
        };
        const curve = (kind: CurveKind): FlowEdge<LinkEdgeData> => ({
          id: `${e.a}|${e.b}${CURVE_SUFFIX[kind]}`,
          source: e.a,
          target: e.b,
          type: "link",
          data: { count: count[kind], kind, kinds, awayBy: awayBy(kind) },
        });
        // The dotted curve first: the solid curves draw over it.
        return [...kinds].reverse().map(curve);
      }),
    [edges, awayLinks],
  );

  const onPair = useCallback((a: string, b: string) => onSelect({ a, b }), [onSelect]);
  const pills = useMemo(
    () =>
      placePills(
        flowEdges,
        new Map(
          flowNodes.map((n) => [
            n.id,
            {
              x: n.position.x,
              y: n.position.y,
              width: n.width ?? (n.data.generated ? CLOUD_WIDTH : TILE_WIDTH),
              height: n.height ?? (n.data.generated ? CLOUD_HEIGHT : TILE_HEIGHT),
            },
          ]),
        ),
      ),
    [flowEdges, flowNodes],
  );
  const canvas = useMemo(
    () => ({ hoverId, litIds, selection, linkFromId, onHover: setHoverId, onPair, pills }),
    [hoverId, litIds, selection, linkFromId, onPair, pills],
  );


  // The structure a command gave the graph; null = the grid.
  const [structure, setStructure] = useState<GraphStructure | null>(() => readStructure(notebookId));
  const structureRef = useRef(structure);
  /** The shape the graph holds now, for the Undo of the change about to come. */
  const shapeNow = useCallback((): GraphShape => {
    const kept = placesOf(notebookId);
    return { places: kept ? new Map(kept) : null, structure: structureRef.current };
  }, [notebookId]);

  // The nodes slide to new places, the view following, as a desktop's Clean
  // Up does: Arrange, a structure, and Undo all move the nodes this way.
  const sliding = useRef(0);
  useEffect(() => () => cancelAnimationFrame(sliding.current), []);
  const slideTo = useCallback(
    (target: Map<string, Point>, done: () => void) => {
      cancelAnimationFrame(sliding.current);
      sliding.current = 0;
      const from = new Map(flow.getNodes().map((n) => [n.id, n.position] as const));
      const el = wrapRef.current;
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!el || still) {
        setFlowNodes((current) => current.map((n) => (target.has(n.id) ? { ...n, position: target.get(n.id)! } : n)));
        done();
        window.setTimeout(() => {
          try {
            flow.fitView({ ...FIT, duration: still ? 0 : 300 });
          } catch {
            /* non-critical */
          }
        }, 60);
        return;
      }
      // The view the new places will fill, reached over the same time as the nodes.
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const n of flow.getNodes()) {
        const to = target.get(n.id) ?? n.position;
        x0 = Math.min(x0, to.x);
        y0 = Math.min(y0, to.y);
        x1 = Math.max(x1, to.x + (n.width ?? TILE_WIDTH));
        y1 = Math.max(y1, to.y + (n.height ?? TILE_HEIGHT));
      }
      if (x1 > x0) {
        // A group's region stands a little outside its nodes.
        const room = structureRef.current?.kind === "groups" ? GROUP_PAD + GROUP_HEAD : 0;
        const view = getViewportForBounds(
          { x: x0 - room, y: y0 - room, width: x1 - x0 + room * 2, height: y1 - y0 + room * 2 },
          el.clientWidth,
          el.clientHeight,
          FIT.minZoom,
          FIT.maxZoom,
          FIT.padding,
        );
        flow.setViewport(view, { duration: ARRANGE_MS });
      }
      const start = performance.now();
      const step = (now: number) => {
        const p = Math.min(1, (now - start) / ARRANGE_MS);
        // Ease in and out: a node starts slow, travels, and settles.
        const k = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
        setFlowNodes((current) =>
          current.map((n) => {
            const a = from.get(n.id);
            const b = target.get(n.id);
            if (!a || !b) return n;
            return { ...n, position: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k } };
          }),
        );
        if (p < 1) {
          sliding.current = requestAnimationFrame(step);
          return;
        }
        sliding.current = 0;
        done();
      };
      sliding.current = requestAnimationFrame(step);
    },
    [flow, setFlowNodes],
  );

  /** The graph takes a shape: it is kept (the places per browser, the
      structure beside them) and the nodes slide to it. Places of null are
      the grid arranging itself again. */
  const setShape = useCallback(
    (next: GraphShape, share = true) => {
      // An editor's shape is the project's: saved for every person of it.
      if (share && canEdit) saveSharedShape(notebookId, next);
      placed.set(notebookId, next.places);
      if (next.places) writePlaces(notebookId, next.places);
      else clearPlaces(notebookId);
      writeStructure(notebookId, next.structure);
      structureRef.current = next.structure;
      setStructure(next.structure);
      const target = next.places ?? layout;
      if (!target) {
        setMoved(next.places !== null);
        return;
      }
      slideTo(target, () => setMoved(next.places !== null));
    },
    [notebookId, layout, slideTo, canEdit],
  );
  const restoreStep = useCallback(
    (label: string, shape: GraphShape, id?: string) =>
      pushGraphUndo(notebookId, { id, label, run: () => requestShape(notebookId, { type: "restore", shape }) }),
    [notebookId],
  );

  // A command's structure, and an Undo's shape, arrive as requests
  // (lib/graph/undo.ts): the box that takes the command is not the canvas.
  useEffect(
    () =>
      onShapeRequest(notebookId, (request) => {
        if (request.type === "restore") {
          setShape(request.shape);
          return;
        }
        const before = shapeNow();
        const asked = request.structure;
        setShape(
          asked.kind === "grid"
            ? { places: null, structure: null }
            : { places: structureLayout(asked, nodes, edges, aspect ?? 1.6), structure: asked },
        );
        restoreStep(request.label, before, request.undoId);
      }),
    [notebookId, nodes, edges, aspect, setShape, shapeNow, restoreStep],
  );

  const dragFrom = useRef<GraphShape | null>(null);
  const onNodeDragStart = useCallback(() => {
    dragFrom.current = shapeNow();
  }, [shapeNow]);
  const onNodeDragStop = useCallback(
    (_: unknown, node: FlowNode) => {
      // The first node the reader moves fixes every node where it stands.
      const kept = placesOf(notebookId) ?? new Map(flow.getNodes().map((n) => [n.id, n.position] as const));
      kept.set(node.id, node.position);
      placed.set(notebookId, kept);
      writePlaces(notebookId, kept);
      setMoved(true);
      if (dragFrom.current) restoreStep(t("panes.graphUndoMove"), dragFrom.current);
      dragFrom.current = null;
      if (canEdit) saveSharedShape(notebookId, { places: new Map(kept), structure: structureRef.current });
    },
    [notebookId, flow, restoreStep, t, canEdit],
  );

  // The shared shape (lib/graph/shared-shape.ts): a shape newer than the one
  // this browser holds is taken, and the nodes slide to it. Not while the
  // reader drags a node, and not while a save of the reader's own shape is
  // on its way: that save is the newer shape. A node the shared shape does
  // not name keeps its place.
  const sharedRef = useRef(shared);
  const [arrangedBy, setArrangedBy] = useState<string | null>(null);
  const takeShared = useCallback(() => {
    const from = sharedRef.current;
    if (!from || dragFrom.current || shapeSaving(notebookId)) return;
    const stamp = readShapeStamp(notebookId);
    if (stamp !== null && from.at <= stamp) return;
    const now = shapeNow();
    const places = from.places ? new Map<string, Point>(Object.entries(from.places)) : null;
    if (places && now.places) for (const [id, p] of now.places) if (!places.has(id)) places.set(id, p);
    const next: GraphShape = { places, structure: from.structure };
    writeShapeStamp(notebookId, from.at);
    if (sameShape(now, next)) return;
    // The first shared shape over this browser's own places: those are kept.
    if (stamp === null) keepOwnPlaces(notebookId);
    setShape(next, false);
    if (from.userId && from.userId !== myId) setArrangedBy(from.userId);
  }, [notebookId, shapeNow, setShape, myId]);
  const sharedAt = shared?.at ?? null;
  useEffect(() => {
    sharedRef.current = shared;
    takeShared();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new shape is a new time
  }, [sharedAt, takeShared]);
  useEffect(() => onShapeSaved(notebookId, takeShared), [notebookId, takeShared]);
  useEffect(() => {
    if (!arrangedBy) return;
    const timer = window.setTimeout(() => setArrangedBy(null), 8000);
    return () => window.clearTimeout(timer);
  }, [arrangedBy]);
  const arranger = arrangedBy ? people[arrangedBy] : undefined;

  // Arrange: the kept places and the structure are dropped and every node
  // slides back to its place on the grid.
  const arrange = useCallback(() => {
    const before = shapeNow();
    setShape({ places: null, structure: null });
    restoreStep(t("panes.graphUndoArrange"), before);
  }, [shapeNow, setShape, restoreStep, t]);
  const groups = useMemo(() => (structure?.kind === "groups" ? normalizeGroups(nodes, structure.groups) : null), [structure, nodes]);

  return (
    <div ref={wrapRef} className="corpus-graph relative h-full w-full">
      <CanvasContext.Provider value={canvas}>
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onNodeDragStart={onNodeDragStart}
          onNodeDragStop={onNodeDragStop}
          onNodeClick={(e, node) => {
            if (linkFromId) {
              if (node.id !== linkFromId) onLinkTo?.(node.id);
              return;
            }
            if (onToggleSelect && (picking || e.shiftKey || e.metaKey || e.ctrlKey)) {
              onToggleSelect(node.id);
              return;
            }
            onSelect({ nodeId: node.id });
          }}
          // A double-click opens the document. Not while a click has another
          // job: the other end of a new link, or a pick.
          onNodeDoubleClick={(e, node) => {
            if (linkFromId || picking || e.shiftKey || e.metaKey || e.ctrlKey) return;
            onOpenNode?.(node.id);
          }}
          onEdgeClick={(_, edge) => onSelect({ a: edge.source, b: edge.target })}
          // A click on the empty canvas closes the links panel: every node
          // and curve shows in full again. A drag of the canvas is no click.
          onPaneClick={() => {
            if (selection) onSelect(null);
          }}
          onNodeMouseEnter={(_, node) => setHoverId(node.id)}
          onNodeMouseLeave={() => setHoverId(null)}
          onEdgeMouseEnter={(_, edge) => setHoverId(edge.id)}
          onEdgeMouseLeave={() => setHoverId(null)}
          // An edge's mouse-leave is lost when the hovered edge re-renders:
          // the pointer on the pane itself clears the hover.
          onPaneMouseMove={(e) => {
            if (e.target instanceof Element && e.target.classList.contains("react-flow__pane")) setHoverId(null);
          }}
          // Drag empty space to pan, two fingers on a trackpad pan, pinch or
          // Ctrl/Cmd+wheel zooms. Double-click zoom is off: it fires on a
          // double tap of a node.
          panOnDrag
          panOnScroll
          zoomOnPinch
          zoomOnScroll={false}
          zoomActivationKeyCode={["Meta", "Control"]}
          zoomOnDoubleClick={false}
          minZoom={0.1}
          maxZoom={2.5}
          nodeDragThreshold={4}
          proOptions={{ hideAttribution: true }}
          nodesDraggable
          nodesConnectable={false}
          edgesFocusable={false}
        >
          {groups && <GroupRegions groups={groups} nodes={flowNodes} />}
          <Controls position="bottom-right" showInteractive={false} fitViewOptions={{ ...FIT, duration: 400 }} />
        </ReactFlow>
        {edges.length > 0 && <GraphKey />}
        {arranger && (
          <div
            data-graph-arranged-by={arranger.id}
            role="status"
            className="pointer-events-none absolute top-3 left-4 z-10 flex items-center gap-2 rounded-full bg-sand-100 py-[5px] pr-3.5 pl-[5px] text-[13px] text-sand-700 shadow-soft"
          >
            <PersonBadge person={arranger} size={22} />
            {t("panes.graphArrangedBy", { name: arranger.name })}
          </div>
        )}
        {moved && (
          <button
            type="button"
            onClick={arrange}
            data-track="graph-arrange"
            className="absolute top-3 right-4 z-10 flex items-center gap-1.5 rounded-full bg-sand-100 px-3.5 py-[7px] text-[13px] text-sand-700 shadow-soft hover:bg-clay-100 hover:text-clay-800"
          >
            {t("panes.graphArrange")}
          </button>
        )}
      </CanvasContext.Provider>
    </div>
  );
}

export default function GraphView(props: {
  notebookId: string;
  activeDocumentId: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  selection: LinkSelection | null;
  onSelect: (selection: LinkSelection | null) => void;
  linkFromId?: string | null;
  onLinkTo?: (documentId: string) => void;
  selectedIds?: Set<string>;
  picking?: boolean;
  onToggleSelect?: (documentId: string) => void;
  onOpenNode?: (documentId: string) => void;
  shared?: SharedShape | null;
  awayLinks?: Record<string, string>;
}) {
  return (
    <ReactFlowProvider>
      <GraphCanvas {...props} />
    </ReactFlowProvider>
  );
}
