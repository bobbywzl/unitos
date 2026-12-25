"use client";

// The sidebar's search (SPEC.md §6): one query for the Notes tab and the
// Annotations tab of a project, so the words typed in one tab filter the
// other too. Kept in the page's memory alone: a reload starts with no search.

import { useCallback, useSyncExternalStore } from "react";

const queries = new Map<string, string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSidebarSearch(notebookId: string): [string, (query: string) => void] {
  const query = useSyncExternalStore(
    subscribe,
    () => queries.get(notebookId) ?? "",
    () => "",
  );
  const setQuery = useCallback(
    (next: string) => {
      if ((queries.get(notebookId) ?? "") === next) return;
      queries.set(notebookId, next);
      for (const listener of listeners) listener();
    },
    [notebookId],
  );
  return [query, setQuery];
}
