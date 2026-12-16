import type { Point } from "@/lib/graph/layout";

// Where the reader put the nodes of a project's graph (SPEC.md §13): kept
// per browser from the first node the reader drags, so the graph arranges
// itself until then and holds still after. Arrange clears it.

const key = (notebookId: string) => `unitos-graph-places:${notebookId}`;

/** The kept places, or null while the reader has moved no node. */
export function readPlaces(notebookId: string): Map<string, Point> | null {
  try {
    const raw = window.localStorage.getItem(key(notebookId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const places = new Map<string, Point>();
    for (const [id, p] of Object.entries(parsed as Record<string, unknown>)) {
      if (!p || typeof p !== "object") continue;
      const { x, y } = p as { x?: unknown; y?: unknown };
      if (typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)) places.set(id, { x, y });
    }
    return places.size > 0 ? places : null;
  } catch {
    return null;
  }
}

export function writePlaces(notebookId: string, places: Map<string, Point>): void {
  try {
    window.localStorage.setItem(key(notebookId), JSON.stringify(Object.fromEntries(places)));
  } catch {
    // Storage refused: the places last while the page is open.
  }
}

export function clearPlaces(notebookId: string): void {
  try {
    window.localStorage.removeItem(key(notebookId));
  } catch {
    // Nothing kept, nothing to clear.
  }
}
