"use client";

import { useEffect, useState } from "react";

// A pending link (SPEC.md §13): the first end of a link, held while the
// reader finds the other end — a passage in this or another document, or an
// annotation or a note (its Link here). It is kept per browser tab in
// sessionStorage, scoped to one project, so it lives through opening
// another document, the annotations full page, or the notes full page; every
// surface that shows it hears a change through one window event.

export type PendingLinkAnchor = {
  blockId: string;
  startOffset: number;
  endOffset: number;
  quotedText: string;
  prefix: string;
  suffix: string;
};

export type PendingLinkBase = {
  fromDocumentId: string;
  /** The first end's quote. A link started on an annotation or a note
      carries `noteId` and may carry no block: the server reads the note's
      own quote (api/links). */
  anchor: PendingLinkAnchor;
  /** The annotation or the note the link starts on. */
  noteId?: string;
};

export const PENDING_LINK_STORE = "unitos-pending-link";
export const PENDING_LINK_EVENT = "dissect:pending-link";

export function readPendingLink<P extends PendingLinkBase = PendingLinkBase>(notebookId: string): P | null {
  try {
    const raw = sessionStorage.getItem(PENDING_LINK_STORE);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<PendingLinkBase> & { notebookId?: string };
    if (stored.notebookId !== notebookId) return null;
    if (!stored.fromDocumentId || !stored.anchor?.quotedText) return null;
    if (!stored.anchor.blockId && !stored.noteId) return null;
    return {
      fromDocumentId: stored.fromDocumentId,
      anchor: stored.anchor,
      ...(stored.noteId ? { noteId: stored.noteId } : {}),
    } as P;
  } catch {
    return null;
  }
}

export function storePendingLink(notebookId: string, pending: PendingLinkBase | null): void {
  try {
    if (pending) sessionStorage.setItem(PENDING_LINK_STORE, JSON.stringify({ notebookId, ...pending }));
    else sessionStorage.removeItem(PENDING_LINK_STORE);
  } catch {
    // Storage can be unavailable (private mode); the link then lives in memory only.
  }
}

/** Set the pending link and tell every surface. */
export function setPendingLink(notebookId: string, pending: PendingLinkBase | null): void {
  storePendingLink(notebookId, pending);
  window.dispatchEvent(new CustomEvent(PENDING_LINK_EVENT, { detail: pending }));
}

/** Start a link on an annotation or a note: it is the first end, with the
    words it quotes. */
export function startLinkFromNote(
  notebookId: string,
  from: { noteId: string; documentId: string; words: string },
): void {
  setPendingLink(notebookId, {
    fromDocumentId: from.documentId,
    noteId: from.noteId,
    anchor: { blockId: "", startOffset: 0, endOffset: 0, quotedText: from.words, prefix: "", suffix: "" },
  });
}

/** The project's pending link, read after hydration and kept current. */
export function usePendingLink(notebookId: string): PendingLinkBase | null {
  const [pending, setPending] = useState<PendingLinkBase | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPending(readPendingLink(notebookId));
    const onPending = () => setPending(readPendingLink(notebookId));
    window.addEventListener(PENDING_LINK_EVENT, onPending);
    return () => window.removeEventListener(PENDING_LINK_EVENT, onPending);
  }, [notebookId]);
  return pending;
}
