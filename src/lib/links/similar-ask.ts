"use client";

import { api } from "@/lib/api";

// Similar links, in the browser (SPEC.md §13): the page that made a link
// asks for the link's one run, and the graph hears how it went. The run is
// the server's (lib/links/similar.ts); a failed ask is a run that found
// nothing, and the link the reader made is never touched by it.

export const SIMILAR_LINKS_EVENT = "unitos:similar-links";

export type SimilarLinksEvent = {
  notebookId: string;
  linkId: string;
  /** looking: the run started. done: it ended, with how many it stored. */
  state: "looking" | "done";
  linkCount: number;
};

function tell(detail: SimilarLinksEvent): void {
  window.dispatchEvent(new CustomEvent<SimilarLinksEvent>(SIMILAR_LINKS_EVENT, { detail }));
}

/** Ask for the similar links of a link the reader just made. Returns at
    once: the graph is told when the run starts and when it ends. */
export function askSimilarLinks(notebookId: string, linkId: string): void {
  tell({ notebookId, linkId, state: "looking", linkCount: 0 });
  void api<{ linkCount: number }>(`/api/links/${linkId}/similar`, "POST", { notebookId })
    .then((result) => tell({ notebookId, linkId, state: "done", linkCount: result.linkCount }))
    .catch(() => tell({ notebookId, linkId, state: "done", linkCount: 0 }));
}

// The similar links the reader was told about, per project and browser: the
// graph's notice counts the ones not in this list.
const seenKey = (notebookId: string) => `unitos-similar-links-seen:${notebookId}`;
const SEEN_MAX = 400;

export function readSeenSimilarLinks(notebookId: string): Set<string> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(seenKey(notebookId)) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function markSimilarLinksSeen(notebookId: string, linkIds: string[]): void {
  try {
    const seen = [...new Set([...readSeenSimilarLinks(notebookId), ...linkIds])].slice(-SEEN_MAX);
    window.localStorage.setItem(seenKey(notebookId), JSON.stringify(seen));
  } catch {
    // Storage refused: the notice shows again on the next load.
  }
}
