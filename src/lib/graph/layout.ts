import type { GraphEdge, GraphNode } from "@/lib/types";

// The graph's layout (SPEC.md §13): the nodes on an even grid, one node per
// cell, every cell the same distance from the next. Which node stands in
// which cell is chosen so the curves are short, cross each other as little
// as they can, and run under no node. The same graph always lays out the
// same way: nothing here is random.

export const TILE_WIDTH = 220;
export const TILE_HEIGHT = 104;
/** One node's room on the grid: the node, and the space the curves need. */
export const CELL_WIDTH = 340;
export const CELL_HEIGHT = 230;

export type Point = { x: number; y: number };

/** The grid for `count` nodes on a canvas of this shape (width / height). */
export function gridShape(count: number, aspect: number): { columns: number; rows: number } {
  const columns = Math.max(1, Math.min(count, Math.round(Math.sqrt((count * aspect * CELL_HEIGHT) / CELL_WIDTH))));
  return { columns, rows: Math.max(1, Math.ceil(count / columns)) };
}

/** The top left corner of a cell's node. */
export function cellPoint(cell: number, columns: number): Point {
  return { x: (cell % columns) * CELL_WIDTH, y: Math.floor(cell / columns) * CELL_HEIGHT };
}

// What one arrangement costs. A curve under a node hides a link, so it
// costs the most; then a crossing; then length, so linked documents stand
// near each other.
const COST_UNDER = 12;
const COST_CROSSING = 3;
const COST_LENGTH = 1;
/** A generated document is the point its sources connect to: it is pulled
    to the middle of the grid. */
const COST_OFF_CENTER = 0.6;
/** Past this much work in one pass the crossings are not counted. */
const WORK_MAX = 6_000_000;
const PASSES_MAX = 8;
/** How many more starts a small graph is settled from. */
const STARTS_MORE = 5;

type Segment = { a: number; b: number; weight: number };

function crosses(p1: Point, p2: Point, p3: Point, p4: Point): boolean {
  const d = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = d(p3, p4, p1);
  const d2 = d(p3, p4, p2);
  const d3 = d(p1, p2, p3);
  const d4 = d(p1, p2, p4);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** The segment from p1 to p2 passes through the box around `center`. */
function under(p1: Point, p2: Point, center: Point): boolean {
  const halfW = TILE_WIDTH / 2 + 8;
  const halfH = TILE_HEIGHT / 2 + 8;
  // Liang–Barsky against the box.
  let t0 = 0;
  let t1 = 1;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const edges: [number, number][] = [
    [-dx, p1.x - (center.x - halfW)],
    [dx, center.x + halfW - p1.x],
    [-dy, p1.y - (center.y - halfH)],
    [dy, center.y + halfH - p1.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
}

/** Where each node stands: the top left corner of its place on the grid. */
export function gridLayout(nodes: GraphNode[], edges: GraphEdge[], aspect: number): Map<string, Point> {
  const count = nodes.length;
  const out = new Map<string, Point>();
  if (count === 0) return out;
  const { columns, rows } = gridShape(count, aspect);
  const cells = columns * rows;
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const segments: Segment[] = [];
  const degree = new Array<number>(count).fill(0);
  const neighbors = nodes.map(() => new Set<number>());
  for (const e of edges) {
    const a = index.get(e.a);
    const b = index.get(e.b);
    if (a === undefined || b === undefined) continue;
    // What joins the pair: its links, its recommended links, its sources.
    const joined = e.links.length + e.sources;
    degree[a] += joined;
    if (a === b) continue;
    degree[b] += joined;
    neighbors[a].add(b);
    neighbors[b].add(a);
    segments.push({ a, b, weight: 1 + Math.log2(Math.max(1, joined)) / 3 });
  }

  // The start: a walk over the links from the most linked document, in rows
  // that run left to right, then right to left, so the walk's next document
  // stays beside the last one.
  const byDegree = (x: number, y: number) => degree[y] - degree[x] || nodes[x].id.localeCompare(nodes[y].id);
  const order: number[] = [];
  const seen = new Set<number>();
  for (const start of nodes.map((_, i) => i).sort(byDegree)) {
    if (seen.has(start)) continue;
    seen.add(start);
    const queue = [start];
    while (queue.length) {
      const cur = queue.shift()!;
      order.push(cur);
      for (const n of [...neighbors[cur]].filter((n) => !seen.has(n)).sort(byDegree)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  // cellOf[node] = cell; nodeAt[cell] = node or -1.
  const cellOf = new Array<number>(count);
  const nodeAt = new Array<number>(cells).fill(-1);
  const place = (walk: number[], snake: boolean) => {
    nodeAt.fill(-1);
    walk.forEach((node, i) => {
      const row = Math.floor(i / columns);
      const cell = row * columns + (snake && row % 2 === 1 ? columns - 1 - (i % columns) : i % columns);
      cellOf[node] = cell;
      nodeAt[cell] = node;
    });
  };

  const centers = Array.from({ length: cells }, (_, cell) => {
    const p = cellPoint(cell, columns);
    return { x: p.x + TILE_WIDTH / 2, y: p.y + TILE_HEIGHT / 2 };
  });
  const middle = { x: (centers[0].x + centers[cells - 1].x) / 2, y: (centers[0].y + centers[cells - 1].y) / 2 };
  const pairs = (cells * cells) / 2;
  const underWork = segments.length * count;
  const withCrossings = pairs * (underWork + segments.length * segments.length) <= WORK_MAX;
  const cost = (): number => {
    let total = 0;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const p1 = centers[cellOf[s.a]];
      const p2 = centers[cellOf[s.b]];
      total += COST_LENGTH * s.weight * Math.hypot((p2.x - p1.x) / CELL_WIDTH, (p2.y - p1.y) / CELL_HEIGHT);
      for (let n = 0; n < count; n++) {
        if (n !== s.a && n !== s.b && under(p1, p2, centers[cellOf[n]])) total += COST_UNDER;
      }
      if (!withCrossings) continue;
      for (let j = i + 1; j < segments.length; j++) {
        const o = segments[j];
        if (o.a === s.a || o.a === s.b || o.b === s.a || o.b === s.b) continue;
        if (crosses(p1, p2, centers[cellOf[o.a]], centers[cellOf[o.b]])) total += COST_CROSSING;
      }
    }
    for (let n = 0; n < count; n++) {
      if (!nodes[n].generated) continue;
      const p = centers[cellOf[n]];
      total += COST_OFF_CENTER * Math.hypot((p.x - middle.x) / CELL_WIDTH, (p.y - middle.y) / CELL_HEIGHT);
    }
    return total;
  };
  const swap = (x: number, y: number) => {
    const nx = nodeAt[x];
    const ny = nodeAt[y];
    nodeAt[x] = ny;
    nodeAt[y] = nx;
    if (nx >= 0) cellOf[nx] = y;
    if (ny >= 0) cellOf[ny] = x;
  };
  // Swap two cells while a swap lowers the cost.
  const perPass = pairs * (underWork + (withCrossings ? segments.length * segments.length : 0));
  const passes = segments.length === 0 ? 0 : Math.max(1, Math.min(PASSES_MAX, Math.floor((4 * WORK_MAX) / Math.max(1, perPass))));
  const settle = (): number => {
    let best = cost();
    for (let pass = 0; pass < passes; pass++) {
      let improved = false;
      for (let x = 0; x < cells; x++) {
        for (let y = x + 1; y < cells; y++) {
          if (nodeAt[x] < 0 && nodeAt[y] < 0) continue;
          swap(x, y);
          const next = cost();
          if (next < best - 1e-9) {
            best = next;
            improved = true;
          } else swap(x, y);
        }
      }
      if (!improved) break;
    }
    return best;
  };
  // Swapping stops at the first arrangement no swap improves, so a small
  // graph is settled from several starts and the best one stands: the walk,
  // the walk in plain rows, the walk backward, and the walk in a few fixed
  // other orders.
  const starts: { walk: number[]; snake: boolean }[] = [{ walk: order, snake: true }];
  if (perPass * passes <= WORK_MAX / 2) {
    starts.push({ walk: order, snake: false }, { walk: [...order].reverse(), snake: true });
    for (let salt = 1; salt <= STARTS_MORE; salt++) {
      const mixed = [...order];
      let h = salt * 2654435761;
      for (let i = mixed.length - 1; i > 0; i--) {
        h = (Math.imul(h ^ (h >>> 15), 2246822519) + i) >>> 0;
        const k = h % (i + 1);
        [mixed[i], mixed[k]] = [mixed[k], mixed[i]];
      }
      starts.push({ walk: mixed, snake: false });
    }
  }
  let bestCost = Infinity;
  let bestCells: number[] = [];
  for (const start of starts) {
    place(start.walk, start.snake);
    const settled = settle();
    if (settled < bestCost - 1e-9) {
      bestCost = settled;
      bestCells = [...cellOf];
    }
  }
  bestCells.forEach((cell, node) => (cellOf[node] = cell));
  nodes.forEach((n, i) => out.set(n.id, cellPoint(cellOf[i], columns)));
  return out;
}

/** A place for a node that joined a graph the reader arranged by hand: the
    first cell of the grid, then of the rows under it, that no node covers. */
export function freePlace(taken: Point[], columns: number): Point {
  for (let cell = 0; ; cell++) {
    const p = cellPoint(cell, Math.max(1, columns));
    if (!taken.some((t) => Math.abs(t.x - p.x) < TILE_WIDTH + 20 && Math.abs(t.y - p.y) < TILE_HEIGHT + 20)) return p;
  }
}
