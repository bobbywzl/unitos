"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";

// The conversation in progress (SPEC.md §22): when the reader last typed in
// or sent from the assistant's box in the graph, per project for the browser.
// Within the hour after it, the box is a conversation: the turns stand over
// the box and the box takes a reply, not a search. After the hour, or on ✕,
// the box reads Search or ask again. The turns themselves are kept elsewhere
// (lib/kept-chat.ts) and nothing here removes one.

export const CONVERSATION_IDLE_MS = 60 * 60 * 1000;

const key = (notebookId: string) => `unitos-assistant-box-active:${notebookId}`;
const memory = new Map<string, number>();
const listeners = new Set<() => void>();

function read(notebookId: string): number {
  try {
    const stored = Number(localStorage.getItem(key(notebookId)));
    return fresh(stored);
  } catch {
    // Blocked store: the memory's copy, for this tab.
    return fresh(memory.get(notebookId) ?? 0);
  }
}

/** The stamp while its hour runs, else 0. */
function fresh(at: number): number {
  return Number.isFinite(at) && at > 0 && Date.now() - at < CONVERSATION_IDLE_MS ? at : 0;
}

function write(notebookId: string, at: number) {
  memory.set(notebookId, at);
  try {
    if (at > 0) localStorage.setItem(key(notebookId), String(at));
    else localStorage.removeItem(key(notebookId));
  } catch {
    // Blocked store: the memory keeps it for this tab.
  }
  for (const listener of listeners) listener();
}

function watch(listener: () => void) {
  listeners.add(listener);
  // Another tab on the same project.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/**
 * `active`: the reader typed or sent within the hour, and did not press ✕.
 * `touch` stamps now; `end` clears the stamp. The stamp is cleared when the
 * hour runs out, so the box turns back while the graph stays open.
 */
export function useConversationStamp(notebookId: string): { active: boolean; touch: () => void; end: () => void } {
  const at = useSyncExternalStore(
    watch,
    () => read(notebookId),
    () => 0,
  );
  useEffect(() => {
    if (at <= 0) return;
    const left = at + CONVERSATION_IDLE_MS - Date.now();
    const timer = setTimeout(() => {
      // Typed or sent since, in this tab or another: that stamp stands.
      if (read(notebookId) === 0) write(notebookId, 0);
    }, Math.max(0, left) + 50);
    return () => clearTimeout(timer);
  }, [at, notebookId]);
  const touch = useCallback(() => write(notebookId, Date.now()), [notebookId]);
  const end = useCallback(() => write(notebookId, 0), [notebookId]);
  return { active: at > 0, touch, end };
}
