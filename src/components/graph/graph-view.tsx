"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import ReactFlow, {
  Controls,
  EdgeLabelRenderer,
  Handle,
  Position,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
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

// The graph (SPEC.md §13): every document of the project as a node on a
// pan/zoom canvas, the links between two documents as one curve. The nodes
// fill the screen in rows, linked documents side by side, and each drags by
// any point of it. The more links between two documents, the thicker and
// deeper the curve; a pair held together only by recommended links draws in
// sand. A click on a node or on a curve opens its links in the links panel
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

const TILE_WIDTH = 220;
const TILE_HEIGHT = 104;
// One node's room in the layout: the node, and the space the curves need.
const CELL_WIDTH = 340;
const CELL_HEIGHT = 230;
const FIT = { padding: 0.08, maxZoom: 1.25, minZoom: 0.2 };

// What the nodes and curves read: the hovered neighborhood and the panel's
// selection. It rides a context, never node or edge data: rebuilding the
// arrays on every hover replaces reactflow's elements, which can eat a click
// landing in the same frame.
const CanvasContext = createContext<{
  hoverId: string | null;
  litIds: Set<string> | null;
  selection: LinkSelection | null;
  linkFromId: string | null;
}>({ hoverId: null, litIds: null, selection: null, linkFromId: null });

type DocumentNodeData = {
  title: string;
  hasVideo: boolean;
  linkCount: number;
  active: boolean;
  picked: boolean; // picked for Stitch (SPEC.md §22)
};

type LinkEdgeData = { count: number; recommendedOnly: boolean; stitchOnly: boolean };

function DocumentNode({ id, data }: NodeProps<DocumentNodeData>) {
  const t = useT();
  const { litIds, selection, linkFromId } = useContext(CanvasContext);
  const dim = litIds !== null && !litIds.has(id) && !data.picked;
  const selected = selection !== null && ("nodeId" in selection ? selection.nodeId === id : selection.a === id || selection.b === id);
  const handle = "!pointer-events-none !top-1/2 !h-1 !w-1 !border-0 !opacity-0";
  return (
    <div
      data-graph-node={id}
      className={`flex cursor-grab flex-col gap-1.5 rounded-[18px] border-2 bg-card p-3.5 shadow-soft transition-[opacity,box-shadow,border-color,transform] duration-200 select-none hover:-translate-y-0.5 hover:shadow-float active:cursor-grabbing ${
        selected || linkFromId === id ? "border-clay" : data.active ? "border-clay-300" : "border-transparent"
      } ${data.picked ? "ring-[3px] ring-clay ring-offset-2 ring-offset-paper" : ""}`}
      style={{ width: TILE_WIDTH, minHeight: TILE_HEIGHT, opacity: dim ? 0.3 : 1 }}
    >
      <Handle type="source" position={Position.Top} className={handle} />
      <Handle type="target" position={Position.Top} className={handle} />
      <span className="line-clamp-3 text-[14.5px] leading-snug font-semibold break-words text-ink">{data.title}</span>
      <span className="mt-auto flex items-center gap-1.5 pt-1 text-[11.5px] text-sand-500">
        {data.hasVideo && <FilmIcon size={12} />}
        {data.linkCount === 0
          ? null
          : data.linkCount === 1
            ? t("panes.graphLinksOne")
            : t("panes.graphLinks", { n: data.linkCount })}
      </span>
    </div>
  );
}

// The clay of a curve from the pair's link count, depth 0..1: one link a
// light line, eight or more the deepest.
function edgeTone(depth: number): string {
  return `color-mix(in srgb, var(--clay-400) ${Math.round((1 - depth) * 100)}%, var(--clay-900))`;
}

// One curve between two documents, from node center to node center (the
// nodes cover its ends). Its count stands on a pill at its middle. A loop
// (source === target, SPEC.md §13) is the links inside one document: the
// curve rises over the node's top and returns.
const LOOP_HEIGHT = 150;
const LOOP_HALF_WIDTH = 70;
function LinkEdge({ id, source, target, sourceX, sourceY, targetX, targetY, data }: EdgeProps<LinkEdgeData>) {
  const { hoverId, litIds, selection } = useContext(CanvasContext);
  const count = data?.count ?? 1;
  const recommendedOnly = data?.recommendedOnly ?? false;
  // A pair that only Stitch links connect (lib/links/stitch-link.ts): a thin
  // dotted curve in the link's slate, the same at any count, so a generated
  // document's many links never outweigh the reader's own.
  const stitchOnly = data?.stitchOnly ?? false;
  const selected =
    selection !== null &&
    ("nodeId" in selection
      ? source === selection.nodeId || target === selection.nodeId
      : source === selection.a && target === selection.b);
  const lit = selected || hoverId === id || (hoverId !== null && (source === hoverId || target === hoverId));
  const dim = !lit && (litIds !== null || hoverId !== null);
  const loop = source === target;
  const bow = loop ? 0 : seeded(id, 3) * 40;
  const midX = loop ? sourceX : (sourceX + targetX) / 2 + bow / 2;
  const midY = loop ? sourceY - LOOP_HEIGHT * 0.75 : (sourceY + targetY) / 2;
  const path = loop
    ? `M ${sourceX} ${sourceY} C ${sourceX - LOOP_HALF_WIDTH} ${sourceY - LOOP_HEIGHT}, ${sourceX + LOOP_HALF_WIDTH} ${sourceY - LOOP_HEIGHT}, ${sourceX} ${sourceY}`
    : `M ${sourceX} ${sourceY} Q ${(sourceX + targetX) / 2 + bow} ${midY} ${targetX} ${targetY}`;
  const depth = Math.min(1, Math.max(0, count - 1) / 7);
  const width = stitchOnly ? 1.5 + (lit ? 1 : 0) : 2.5 + depth * 6 + (lit ? 1.2 : 0);
  return (
    <g data-graph-edge={id} style={{ opacity: dim ? 0.12 : 1, transition: "opacity 0.2s ease", cursor: "pointer" }}>
      <path
        d={path}
        fill="none"
        stroke={
          stitchOnly
            ? "var(--kind-link)"
            : recommendedOnly
              ? "var(--sand-400)"
              : edgeTone(lit ? Math.max(depth, 0.5) : depth)
        }
        strokeLinecap="round"
        strokeDasharray={stitchOnly ? "1 6" : undefined}
        opacity={stitchOnly && !lit ? 0.7 : undefined}
        style={{ strokeWidth: width, transition: "stroke-width 0.2s ease" }}
      />
      {/* A wide invisible twin, so the curve is easy to press. */}
      <path d={path} fill="none" stroke="transparent" strokeWidth={28} className="react-flow__edge-interaction" />
      {count > 1 && (
        // The pair's link count on a pill at the curve's middle, in the
        // label layer: over every curve.
        <EdgeLabelRenderer>
          <span
            className={`pointer-events-none absolute flex h-6 min-w-7 items-center justify-center rounded-full px-2 text-[12px] font-bold shadow-soft transition-opacity duration-200 ${
              lit ? "bg-clay text-clay-fg" : stitchOnly ? "bg-card text-sand-500" : "bg-card text-sand-700"
            }${stitchOnly && !lit ? " !h-5 !min-w-6 !px-1.5 !text-[11px] !font-semibold !shadow-none" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${midX}px, ${midY}px)`, opacity: dim ? 0.12 : 1 }}
          >
            {count}
          </span>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}

const nodeTypes = { document: DocumentNode };
const edgeTypes = { link: LinkEdge };

// The nodes in rows that fill the canvas: as many columns as its shape
// takes, the documents in the order of a walk over the links (the most
// linked first), so linked documents stand side by side. Every second row
// is set half a node to the side and every node a little off its place, so
// curves do not run through a row of nodes in one line.
function fillLayout(
  nodes: GraphNode[],
  adjacency: Map<string, Set<string>>,
  degree: Map<string, number>,
  aspect: number,
): Map<string, { x: number; y: number }> {
  const deg = (id: string) => degree.get(id) ?? 0;
  const order: string[] = [];
  const seen = new Set<string>();
  const starts = [...nodes].sort((a, b) => deg(b.id) - deg(a.id) || a.id.localeCompare(b.id));
  for (const start of starts) {
    if (seen.has(start.id)) continue;
    seen.add(start.id);
    const queue = [start.id];
    while (queue.length) {
      const cur = queue.shift()!;
      order.push(cur);
      const next = [...(adjacency.get(cur) ?? [])]
        .filter((n) => !seen.has(n))
        .sort((a, b) => deg(b) - deg(a) || a.localeCompare(b));
      for (const n of next) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  const columns = Math.max(1, Math.min(order.length, Math.round(Math.sqrt((order.length * aspect * CELL_HEIGHT) / CELL_WIDTH))));
  const pos = new Map<string, { x: number; y: number }>();
  order.forEach((id, i) => {
    const row = Math.floor(i / columns);
    // Rows run left to right, then right to left: the walk's next document
    // stays beside the last one at a row's end.
    const column = row % 2 === 0 ? i % columns : columns - 1 - (i % columns);
    pos.set(id, {
      x: column * CELL_WIDTH + (row % 2 === 1 ? CELL_WIDTH * 0.3 : 0) + seeded(id, 11) * 22,
      y: row * CELL_HEIGHT + seeded(id, 17) * 26,
    });
  });
  return pos;
}

// Where each node stands, per project, while the page is open: the layout's
// place when the node first showed, then where the reader dragged it. A new
// link or a closed graph never moves a node.
const placed = new Map<string, Map<string, { x: number; y: number }>>();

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
}: {
  notebookId: string;
  activeDocumentId: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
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

  const { adjacency, degree } = useMemo(() => {
    const adjacency = new Map<string, Set<string>>();
    const degree = new Map<string, number>();
    for (const e of edges) {
      if (!adjacency.has(e.a)) adjacency.set(e.a, new Set());
      if (!adjacency.has(e.b)) adjacency.set(e.b, new Set());
      degree.set(e.a, (degree.get(e.a) ?? 0) + e.links.length);
      // A loop (a === b) is no neighbor of its own node and counts once.
      if (e.a === e.b) continue;
      adjacency.get(e.a)!.add(e.b);
      adjacency.get(e.b)!.add(e.a);
      degree.set(e.b, (degree.get(e.b) ?? 0) + e.links.length);
    }
    return { adjacency, degree };
  }, [edges]);

  const layout = useMemo(
    () => (aspect === null ? null : fillLayout(nodes, adjacency, degree, aspect)),
    [nodes, adjacency, degree, aspect],
  );

  // The lit neighborhood: the hovered node and its linked documents, or a
  // hovered curve's two ends; with nothing hovered, the panel's selection.
  const litIds = useMemo(() => {
    const lit = new Set<string>();
    const addNode = (id: string) => {
      lit.add(id);
      for (const n of adjacency.get(id) ?? []) lit.add(n);
    };
    if (hoverId?.includes("|")) for (const id of hoverId.split("|")) lit.add(id);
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
    if (!placed.has(notebookId)) placed.set(notebookId, new Map());
    const kept = placed.get(notebookId)!;
    for (const n of nodes) if (!kept.has(n.id)) kept.set(n.id, layout.get(n.id) ?? { x: 0, y: 0 });
    setFlowNodes(
      nodes.map((n): FlowNode<DocumentNodeData> => ({
        id: n.id,
        type: "document",
        position: kept.get(n.id)!,
        data: {
          title: n.title,
          hasVideo: n.hasVideo,
          linkCount: degree.get(n.id) ?? 0,
          active: n.id === activeDocumentId,
          picked: selectedIds?.has(n.id) ?? false,
        },
      })),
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
  }, [nodes, degree, layout, activeDocumentId, selectedIds, notebookId, flow, setFlowNodes]);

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
      edges.map((e) => ({
        id: `${e.a}|${e.b}`,
        source: e.a,
        target: e.b,
        type: "link",
        data: { count: e.links.length, recommendedOnly: e.accepted === 0, stitchOnly: e.stitch > 0 && e.stitch === e.links.length },
      })),
    [edges],
  );

  const canvas = useMemo(
    () => ({ hoverId, litIds, selection, linkFromId }),
    [hoverId, litIds, selection, linkFromId],
  );

  const onNodeDragStop = useCallback(
    (_: unknown, node: FlowNode) => {
      placed.get(notebookId)?.set(node.id, node.position);
    },
    [notebookId],
  );

  return (
    <div ref={wrapRef} className="corpus-graph relative h-full w-full">
      <CanvasContext.Provider value={canvas}>
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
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
          onEdgeClick={(_, edge) => onSelect({ a: edge.source, b: edge.target })}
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
          <Controls position="bottom-right" showInteractive={false} fitViewOptions={{ ...FIT, duration: 400 }} />
        </ReactFlow>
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
}) {
  return (
    <ReactFlowProvider>
      <GraphCanvas {...props} />
    </ReactFlowProvider>
  );
}
