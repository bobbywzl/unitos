"use client";

import { useSyncExternalStore } from "react";
import { api } from "@/lib/api";

// An annotation's pin in the browser (SPEC.md §6): a press shows at once on
// every surface — the Annotations tab, the annotations full page, the open
// card — and is put back if the server refuses it. The page's own data
// answers once it is read again.

let local: ReadonlyMap<string, boolean> = new Map();
const NONE: ReadonlyMap<string, boolean> = new Map();
const listeners = new Set<() => void>();

function set(id: string, pinned: boolean | null) {
  const next = new Map(local);
  if (pinned === null) next.delete(id);
  else next.set(id, pinned);
  local = next;
  for (const l of listeners) l();
}

/** The pins pressed in this tab, by annotation: they stand over the page's data. */
export function useAnnotationPins(): ReadonlyMap<string, boolean> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => local,
    () => NONE,
  );
}

/** The annotations with this tab's pins on them. */
export function withPins<T extends { id: string; pinned: boolean }>(items: T[], pins: ReadonlyMap<string, boolean>): T[] {
  if (pins.size === 0) return items;
  return items.map((a) => {
    const pinned = pins.get(a.id);
    return pinned === undefined || pinned === a.pinned ? a : { ...a, pinned };
  });
}

export async function setAnnotationPinned(id: string, pinned: boolean) {
  set(id, pinned);
  try {
    await api(`/api/notes/${id}`, "PATCH", { pinned });
  } catch (err) {
    set(id, null);
    throw err;
  }
}
