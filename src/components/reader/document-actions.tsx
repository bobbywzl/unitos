"use client";

import { useSyncExternalStore } from "react";

// Download and History act on the open document, so they stand on the
// document's own row: the left end of the page editor's toolbar, and the
// reader's band beside the Contents button. The header (workspace.tsx) owns the two
// buttons and draws them into the open document's slot; a document with no
// slot (a recording, slides, a page still loading) keeps them beside its
// title in the header.

const slots = new Map<string, HTMLElement[]>();
const listeners = new Set<() => void>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** The slot of the document's pane, when its row has one. */
export function useDocumentActionsSlot(documentId: string | null): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => (documentId ? (slots.get(documentId)?.at(-1) ?? null) : null),
    () => null,
  );
}

/** Where the header draws Download and History for this document. `look`
    says how the row draws them (globals.css `.doc-actions`). */
export function DocumentActionsSlot({ documentId, look }: { documentId: string; look: "bar" | "band" }) {
  return (
    <div
      ref={(el) => {
        if (!el) return;
        slots.set(documentId, [...(slots.get(documentId) ?? []), el]);
        listeners.forEach((l) => l());
        return () => {
          const rest = (slots.get(documentId) ?? []).filter((s) => s !== el);
          if (rest.length > 0) slots.set(documentId, rest);
          else slots.delete(documentId);
          listeners.forEach((l) => l());
        };
      }}
      data-document-actions={look}
      data-edit-control
      className="doc-actions-slot"
    />
  );
}

/** One button of the two: a pill with its symbol and its name. The row
    decides whether the name shows. */
export function actionClass(on: boolean): string {
  return `doc-action hidden md:flex${on ? " doc-action-on" : ""}`;
}
