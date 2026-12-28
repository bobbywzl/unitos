import type { GraphEdge, GraphNode } from "@/lib/types";
import { gridLayout, TILE_HEIGHT, TILE_WIDTH, type Point } from "@/lib/graph/layout";

// The graph's structure (SPEC.md §13): how its nodes are arranged. The grid
// is the structure the graph opens in (lib/graph/layout.ts). A command in
// the assistant's box changes it: a tree, or groups. A structure moves
// nodes and nothing else: no document, link, note, or annotation changes.
// The same graph and the same structure always lay out the same way.

/** One group of a groups structure: its name and its documents. */
export type GraphGroup = { name: string; ids: string[] };

export type GraphStructure =
  | { kind: "grid" }
  /** rootId: the document at the top; null = the most linked document. */
  | { kind: "tree"; rootId: string | null }
  | { kind: "groups"; groups: GraphGroup[] };

export type StructureKind = GraphStructure["kind"];

/** One node's room in a tree, and in a group: wide enough for a generated
    document's cloud, which is wider and taller than a card. */
const TREE_X = TILE_WIDTH + 70;
const TREE_Y = TILE_HEIGHT + 104;
const GROUP_X = TILE_WIDTH + 70;
const GROUP_Y = TILE_HEIGHT + 76;
/** The room a group keeps around its nodes, the room over them for its
    name, and the room between two groups. */
export const GROUP_PAD = 30;
export const GROUP_HEAD = 40;
const GROUP_GAP = 96;

type Links = {
  /** weight[a].get(b): how many links join a and b. */
  weight: Map<string, Map<string, number>>;
  degree: Map<string, number>;
};

function linksOf(nodes: GraphNode[], edges: GraphEdge[]): Links {
  const ids = new Set(nodes.map((n) => n.id));
  const weight = new Map<string, Map<string, number>>(nodes.map((n) => [n.id, new Map()]));
  const degree = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    if (e.a === e.b || !ids.has(e.a) || !ids.has(e.b)) continue;
    const count = Math.max(1, e.links.length);
    weight.get(e.a)!.set(e.b, (weight.get(e.a)!.get(e.b) ?? 0) + count);
    weight.get(e.b)!.set(e.a, (weight.get(e.b)!.get(e.a) ?? 0) + count);
    degree.set(e.a, (degree.get(e.a) ?? 0) + count);
    degree.set(e.b, (degree.get(e.b) ?? 0) + count);
  }
  return { weight, degree };
}

/** Most linked first; the id settles a tie, so the order never changes. */
function byDegree(links: Links) {
  return (x: string, y: string) => (links.degree.get(y) ?? 0) - (links.degree.get(x) ?? 0) || x.localeCompare(y);
}

/** The tree: the root at the top, the documents it links to under it, the
    documents those link to under them. A document stands under the first
    document that reaches it, the most linked first. Documents no link joins
    to the root make their own trees beside it, and documents with no link
    stand in rows under the trees. */
export function treeLayout(nodes: GraphNode[], edges: GraphEdge[], rootId: string | null): Map<string, Point> {
  const out = new Map<string, Point>();
  if (nodes.length === 0) return out;
  const links = linksOf(nodes, edges);
  const order = nodes.map((n) => n.id).sort(byDegree(links));
  const first = rootId && links.weight.has(rootId) ? rootId : order[0];
  const seen = new Set<string>();
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  const singles: string[] = [];
  for (const start of [first, ...order]) {
    if (seen.has(start)) continue;
    seen.add(start);
    if ((links.weight.get(start)?.size ?? 0) === 0) {
      singles.push(start);
      continue;
    }
    roots.push(start);
    const queue = [start];
    while (queue.length) {
      const cur = queue.shift()!;
      const next = [...(links.weight.get(cur)?.keys() ?? [])]
        .filter((id) => !seen.has(id))
        .sort((x, y) => (links.weight.get(cur)!.get(y) ?? 0) - (links.weight.get(cur)!.get(x) ?? 0) || byDegree(links)(x, y));
      children.set(cur, next);
      for (const id of next) {
        seen.add(id);
        queue.push(id);
      }
    }
  }
  // A leaf takes the next column; a parent stands over the middle of its
  // children.
  let column = 0;
  let depthMax = 0;
  const place = (id: string, depth: number): number => {
    depthMax = Math.max(depthMax, depth);
    const kids = children.get(id) ?? [];
    let x: number;
    if (kids.length === 0) x = column++;
    else {
      const xs = kids.map((kid) => place(kid, depth + 1));
      x = (xs[0] + xs[xs.length - 1]) / 2;
    }
    out.set(id, { x: x * TREE_X, y: depth * TREE_Y });
    return x;
  };
  for (const root of roots) place(root, 0);
  // The documents with no link: rows under the trees, as wide as the trees.
  const columns = Math.max(4, column);
  const top = roots.length > 0 ? (depthMax + 1) * TREE_Y + 40 : 0;
  singles.forEach((id, i) => {
    out.set(id, { x: (i % columns) * TREE_X, y: top + Math.floor(i / columns) * (TILE_HEIGHT + 62) });
  });
  return out;
}

/** The groups as the layout reads them: every id a node of the graph and in
    one group (its first), no empty group, and the nodes no group names in a
    last group with no name. */
export function normalizeGroups(nodes: GraphNode[], groups: GraphGroup[]): GraphGroup[] {
  const ids = new Set(nodes.map((n) => n.id));
  const taken = new Set<string>();
  const out: GraphGroup[] = [];
  for (const group of groups) {
    const own = group.ids.filter((id) => ids.has(id) && !taken.has(id));
    if (own.length === 0) continue;
    for (const id of own) taken.add(id);
    out.push({ name: group.name.trim(), ids: own });
  }
  const rest = nodes.map((n) => n.id).filter((id) => !taken.has(id));
  if (rest.length > 0) out.push({ name: "", ids: rest });
  return out;
}

/** The groups the links make, with no model: each document joins the group
    most of its links go to, until no document moves. A group is named by
    its most linked document. The documents with no link are in no group. */
export function linkGroups(nodes: GraphNode[], edges: GraphEdge[]): GraphGroup[] {
  const links = linksOf(nodes, edges);
  const order = nodes.map((n) => n.id).sort(byDegree(links));
  const label = new Map(order.map((id) => [id, id]));
  for (let round = 0; round < 24; round++) {
    let moved = false;
    for (const id of order) {
      const votes = new Map<string, number>();
      for (const [other, count] of links.weight.get(id) ?? []) {
        const l = label.get(other)!;
        votes.set(l, (votes.get(l) ?? 0) + count);
      }
      if (votes.size === 0) continue;
      const own = label.get(id)!;
      let best = own;
      let bestVotes = votes.get(own) ?? 0;
      for (const [l, v] of [...votes].sort((x, y) => x[0].localeCompare(y[0]))) {
        if (v > bestVotes) {
          best = l;
          bestVotes = v;
        }
      }
      if (best !== own) {
        label.set(id, best);
        moved = true;
      }
    }
    if (!moved) break;
  }
  const members = new Map<string, string[]>();
  for (const id of order) {
    if ((links.weight.get(id)?.size ?? 0) === 0) continue;
    const l = label.get(id)!;
    members.set(l, [...(members.get(l) ?? []), id]);
  }
  const titleOf = new Map(nodes.map((n) => [n.id, n.title]));
  return [...members.values()]
    .sort((x, y) => y.length - x.length || x[0].localeCompare(y[0]))
    .map((ids) => ({ name: titleOf.get(ids[0]) ?? "", ids }));
}

/** The groups: each group's nodes close together on a small grid of their
    own, the most linked first, and the groups side by side in rows, the
    largest first, with room between two groups. */
export function groupsLayout(nodes: GraphNode[], edges: GraphEdge[], groups: GraphGroup[], aspect: number): Map<string, Point> {
  const out = new Map<string, Point>();
  const links = linksOf(nodes, edges);
  const boxes = normalizeGroups(nodes, groups).map((group) => {
    const ids = [...group.ids].sort(byDegree(links));
    const columns = Math.max(1, Math.ceil(Math.sqrt(ids.length * 1.5)));
    const rows = Math.ceil(ids.length / columns);
    return {
      ids,
      columns,
      width: (Math.min(columns, ids.length) - 1) * GROUP_X + TILE_WIDTH + GROUP_PAD * 2,
      height: (rows - 1) * GROUP_Y + TILE_HEIGHT + GROUP_PAD * 2 + GROUP_HEAD,
    };
  });
  // Rows of groups, each row as wide as the canvas's shape asks for.
  const area = boxes.reduce((sum, b) => sum + (b.width + GROUP_GAP) * (b.height + GROUP_GAP), 0);
  const widest = Math.max(0, ...boxes.map((b) => b.width));
  const rowWidth = Math.max(widest, Math.sqrt(area * Math.max(0.6, aspect)));
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const box of boxes) {
    if (x > 0 && x + box.width > rowWidth) {
      x = 0;
      y += rowHeight + GROUP_GAP;
      rowHeight = 0;
    }
    box.ids.forEach((id, i) => {
      out.set(id, {
        x: x + GROUP_PAD + (i % box.columns) * GROUP_X,
        y: y + GROUP_HEAD + GROUP_PAD + Math.floor(i / box.columns) * GROUP_Y,
      });
    });
    x += box.width + GROUP_GAP;
    rowHeight = Math.max(rowHeight, box.height);
  }
  return out;
}

/** Where each node stands in a structure: the top left corner of its place. */
export function structureLayout(structure: GraphStructure, nodes: GraphNode[], edges: GraphEdge[], aspect: number): Map<string, Point> {
  if (structure.kind === "tree") return treeLayout(nodes, edges, structure.rootId);
  if (structure.kind === "groups") return groupsLayout(nodes, edges, structure.groups, aspect);
  return gridLayout(nodes, edges, aspect);
}

/** A stored structure read back: null when it is not one. */
export function parseStructure(value: unknown): GraphStructure | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { kind?: unknown; rootId?: unknown; groups?: unknown };
  if (v.kind === "grid") return { kind: "grid" };
  if (v.kind === "tree") return { kind: "tree", rootId: typeof v.rootId === "string" ? v.rootId : null };
  if (v.kind !== "groups" || !Array.isArray(v.groups)) return null;
  const groups: GraphGroup[] = [];
  for (const g of v.groups as unknown[]) {
    if (!g || typeof g !== "object") continue;
    const { name, ids } = g as { name?: unknown; ids?: unknown };
    if (typeof name !== "string" || !Array.isArray(ids)) continue;
    groups.push({ name, ids: ids.filter((id): id is string => typeof id === "string") });
  }
  return { kind: "groups", groups };
}
