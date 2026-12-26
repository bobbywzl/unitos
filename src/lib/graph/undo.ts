"use client";

import { useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import type { Point } from "@/lib/graph/layout";
import type { GraphStructure } from "@/lib/graph/structure";

// Undo in the graph (SPEC.md §13): every action the reader or the assistant
// takes in the graph leaves one step here, per project, newest last: a
// structure, Arrange, a moved node, links accepted, dismissed, removed, or
// recommended by a command, a page written. The Undo pill shows the newest
// step and Undo takes it back; the step under it shows next. The steps last
// while the page is open. A step on links holds the ids the server gave for
// them (lib/undo.ts), so the server puts the rows back, never the browser.

export type GraphUndoStep = {
  id: string;
  /** What happened, in a few words: the pill's text. */
  label: string;
  run: () => void | Promise<void>;
};

type Stack = { steps: GraphUndoStep[]; hidden: boolean };
const STEPS_MAX = 30;
const stacks = new Map<string, Stack>();
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};
function stackOf(notebookId: string): Stack {
  let stack = stacks.get(notebookId);
  if (!stack) stacks.set(notebookId, (stack = { steps: [], hidden: false }));
  return stack;
}
let serial = 0;

/** An id for a step, made before the step is left. */
export function newGraphUndoId(): string {
  return `u${Date.now().toString(36)}${(serial++).toString(36)}`;
}

/** Leave a step. Returns its id. */
export function pushGraphUndo(notebookId: string, step: { label: string; run: GraphUndoStep["run"]; id?: string }): string {
  const stack = stackOf(notebookId);
  const id = step.id ?? newGraphUndoId();
  stacks.set(notebookId, { steps: [...stack.steps.filter((s) => s.id !== id), { ...step, id }].slice(-STEPS_MAX), hidden: false });
  tell();
  return id;
}

/** Take a step off: the newest, or the one with this id. Null when none. */
export function takeGraphUndo(notebookId: string, id?: string): GraphUndoStep | null {
  const stack = stackOf(notebookId);
  const step = id ? stack.steps.find((s) => s.id === id) : stack.steps[stack.steps.length - 1];
  if (!step) return null;
  stacks.set(notebookId, { steps: stack.steps.filter((s) => s !== step), hidden: false });
  tell();
  return step;
}

/** ✕ on the pill: it goes until the next step; the steps stay. */
export function hideGraphUndo(notebookId: string): void {
  stacks.set(notebookId, { ...stackOf(notebookId), hidden: true });
  tell();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The step the pill shows: the newest, or null. */
export function useGraphUndo(notebookId: string): GraphUndoStep | null {
  return useSyncExternalStore(
    subscribe,
    () => {
      const stack = stacks.get(notebookId);
      return !stack || stack.hidden ? null : (stack.steps[stack.steps.length - 1] ?? null);
    },
    () => null,
  );
}

/** The ids of the steps held, for a row that offers its own Undo. */
export function useGraphUndoIds(notebookId: string): string {
  return useSyncExternalStore(
    subscribe,
    () => (stacks.get(notebookId)?.steps ?? []).map((s) => s.id).join(" "),
    () => "",
  );
}

// ── Links ────────────────────────────────────────────────────────────────

/** The undo id a link route answered with (lib/undo.ts), or null. */
export function undoIdOf(answer: unknown): string | null {
  const id = (answer as { undoId?: unknown } | null)?.undoId;
  return typeof id === "string" && id ? id : null;
}

/** Take back what the server kept under these ids, four at a time. The
    first failure is thrown once every id was tried. */
export async function undoOnServer(undoIds: string[]): Promise<void> {
  let failure: unknown = null;
  let next = 0;
  async function worker() {
    while (next < undoIds.length) {
      const id = undoIds[next++];
      try {
        await api(`/api/undo/${id}`, "POST", {});
      } catch (err) {
        failure ??= err;
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  if (failure) throw failure;
}

// ── The shape: where the nodes stand, and the structure ─────────────────

/** The graph's shape: the places the nodes hold (null = the grid arranges
    itself) and the structure they were given (null = the grid). */
export type GraphShape = { places: Map<string, Point> | null; structure: GraphStructure | null };

export type ShapeRequest =
  /** A command asks for a structure: the canvas lays it out and slides to it. */
  | { type: "structure"; structure: GraphStructure; label: string; undoId?: string }
  /** Undo: the canvas slides back to a shape it held. */
  | { type: "restore"; shape: GraphShape };

const SHAPE_EVENT = "unitos:graph-shape";

/** Ask the open graph of this project to change its shape. */
export function requestShape(notebookId: string, request: ShapeRequest): void {
  window.dispatchEvent(new CustomEvent(SHAPE_EVENT, { detail: { notebookId, request } }));
}

/** The canvas listens. Returns the cleanup. */
export function onShapeRequest(notebookId: string, listener: (request: ShapeRequest) => void): () => void {
  const onEvent = (e: Event) => {
    const detail = (e as CustomEvent<{ notebookId: string; request: ShapeRequest }>).detail;
    if (detail?.notebookId === notebookId) listener(detail.request);
  };
  window.addEventListener(SHAPE_EVENT, onEvent);
  return () => window.removeEventListener(SHAPE_EVENT, onEvent);
}
