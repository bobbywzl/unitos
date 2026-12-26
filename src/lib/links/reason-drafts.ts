"use client";

import { useCallback, useState } from "react";

// The description a reader types on a recommended link before Accept
// (SPEC.md §13). It is a draft: Accept sends it with the link, so the link is
// made with the reader's words, and until then the link stays a recommended
// link as it was. The draft is kept per browser tab in sessionStorage, so a
// reload or a deploy does not take the typed words.

const STORE = "unitos-link-reason-drafts";

type Drafts = Record<string, string>;

function read(notebookId: string): Drafts {
  if (typeof sessionStorage === "undefined") return {};
  try {
    const all = JSON.parse(sessionStorage.getItem(STORE) ?? "{}") as Record<string, Drafts>;
    return all[notebookId] ?? {};
  } catch {
    return {};
  }
}

function store(notebookId: string, drafts: Drafts): void {
  try {
    const all = JSON.parse(sessionStorage.getItem(STORE) ?? "{}") as Record<string, Drafts>;
    sessionStorage.setItem(STORE, JSON.stringify({ ...all, [notebookId]: drafts }));
  } catch {
    // Storage can be unavailable (private mode): the draft lives in the tab's state.
  }
}

/** The project's drafts by link id, and the setter: null drops a link's
    draft (the link was accepted or dismissed, or the words match the link's
    own description again). */
export function useReasonDrafts(notebookId: string): [Drafts, (linkId: string, reason: string | null) => void] {
  // The graph opens on a press, in the browser: the store is read at once.
  const [drafts, setDrafts] = useState<Drafts>(() => read(notebookId));
  const setDraft = useCallback(
    (linkId: string, reason: string | null) => {
      setDrafts((prev) => {
        const next = { ...prev };
        if (reason === null) delete next[linkId];
        else next[linkId] = reason;
        store(notebookId, next);
        return next;
      });
    },
    [notebookId],
  );
  return [drafts, setDraft];
}

/** What Accept sends for a link: its draft as the description, when it has one. */
export function acceptBody(drafts: Drafts, linkId: string): { accept: true; reason?: string } {
  const draft = drafts[linkId];
  return draft === undefined ? { accept: true } : { accept: true, reason: draft.trim() };
}
