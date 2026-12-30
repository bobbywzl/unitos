import { api } from "@/lib/api";
import type { GraphShape } from "@/lib/graph/undo";

// The browser's side of the graph's shared shape (SPEC.md §13,
// lib/graph/shared-shape.ts). An editor's change of the shape is saved
// here, a moment after the last one, whole. The stamp is the time of the
// newest shared shape this browser holds: a shape from the server is taken
// only when it is newer, and never while a save of this browser's own is
// still on its way, so a reader's own move is never pulled back.

const stampKey = (notebookId: string) => `unitos-graph-shape-at:${notebookId}`;

/** The time of the newest shared shape this browser holds, or null. */
export function readShapeStamp(notebookId: string): string | null {
  try {
    return window.localStorage.getItem(stampKey(notebookId));
  } catch {
    return null;
  }
}

/** Keeps the newer of the stamp held and this one. */
export function writeShapeStamp(notebookId: string, at: string): void {
  try {
    const held = window.localStorage.getItem(stampKey(notebookId));
    if (held === null || at > held) window.localStorage.setItem(stampKey(notebookId), at);
  } catch {
    // Storage refused: the stamp lasts while the page is open.
  }
}

/** The places this browser held before the first shared shape took their
    place, kept once beside them, so the reader's own arrangement is never
    lost to a collaborator's. */
export function keepOwnPlaces(notebookId: string): void {
  try {
    const own = `unitos-graph-places-own:${notebookId}`;
    if (window.localStorage.getItem(own) !== null) return;
    const places = window.localStorage.getItem(`unitos-graph-places:${notebookId}`);
    if (places === null) return;
    const structure = window.localStorage.getItem(`unitos-graph-structure:${notebookId}`);
    window.localStorage.setItem(own, JSON.stringify({ places: JSON.parse(places), structure: structure ? JSON.parse(structure) : null }));
  } catch {
    // Nothing kept.
  }
}

const SAVE_AFTER_MS = 500;
const waiting = new Map<string, number>();
const flying = new Map<string, number>();

/** A save of this browser's own shape is waiting or on its way. */
export function shapeSaving(notebookId: string): boolean {
  return waiting.has(notebookId) || (flying.get(notebookId) ?? 0) > 0;
}

const SAVED_EVENT = "unitos:graph-shape-saved";

/** Save the shape for the project's people, a moment after the last change. */
export function saveSharedShape(notebookId: string, shape: GraphShape): void {
  const had = waiting.get(notebookId);
  if (had !== undefined) window.clearTimeout(had);
  const body = { places: shape.places ? Object.fromEntries(shape.places) : null, structure: shape.structure };
  const timer = window.setTimeout(() => {
    waiting.delete(notebookId);
    flying.set(notebookId, (flying.get(notebookId) ?? 0) + 1);
    api<{ at: string }>(`/api/notebooks/${notebookId}/graph-shape`, "PUT", body)
      .then((answer) => writeShapeStamp(notebookId, answer.at))
      // Offline, or a viewer by now: the shape stays in this browser.
      .catch(() => {})
      .finally(() => {
        flying.set(notebookId, Math.max(0, (flying.get(notebookId) ?? 1) - 1));
        if (!shapeSaving(notebookId)) window.dispatchEvent(new CustomEvent(SAVED_EVENT, { detail: notebookId }));
      });
  }, SAVE_AFTER_MS);
  waiting.set(notebookId, timer);
}

/** Runs once no save of this project's shape is waiting or on its way. */
export function onShapeSaved(notebookId: string, listener: () => void): () => void {
  const onEvent = (e: Event) => {
    if ((e as CustomEvent<string>).detail === notebookId) listener();
  };
  window.addEventListener(SAVED_EVENT, onEvent);
  return () => window.removeEventListener(SAVED_EVENT, onEvent);
}

/** Two shapes put every node at the same place and read as the same structure. */
export function sameShape(a: GraphShape, b: GraphShape): boolean {
  if (JSON.stringify(a.structure) !== JSON.stringify(b.structure)) return false;
  if (a.places === null || b.places === null) return a.places === b.places;
  if (a.places.size !== b.places.size) return false;
  for (const [id, p] of a.places) {
    const q = b.places.get(id);
    if (!q || Math.abs(p.x - q.x) > 0.5 || Math.abs(p.y - q.y) > 0.5) return false;
  }
  return true;
}
