// A link end the reader is picking a quote for (SPEC.md §13): the links
// panel's Specific quote opens the end's document, the reader selects the
// words, and Link here moves the end onto them. The pick is kept per browser
// tab in sessionStorage, like a pending link, so it lives through the
// navigation from the graph to the document.

export type LinkPick = {
  notebookId: string;
  linkId: string;
  /** The end that moves: the link's from end, or its to end. */
  end: "from" | "to";
  /** The end's document: the quote is selected there. */
  documentId: string;
  /** The pair the graph opens on again when the pick is done. */
  a: string;
  b: string;
};

const STORE = "unitos-link-pick";

/** The window event that tells every open reader pane the pick changed. */
export const LINK_PICK_EVENT = "dissect:link-pick";
/** The window event that opens the graph on a pair's links (workspace.tsx). */
export const OPEN_GRAPH_EVENT = "dissect:open-graph";

export function readLinkPick(notebookId: string): LinkPick | null {
  try {
    const raw = sessionStorage.getItem(STORE);
    if (!raw) return null;
    const pick = JSON.parse(raw) as Partial<LinkPick>;
    if (pick.notebookId !== notebookId || !pick.linkId || !pick.documentId || !pick.a || !pick.b) return null;
    if (pick.end !== "from" && pick.end !== "to") return null;
    return pick as LinkPick;
  } catch {
    return null;
  }
}

export function storeLinkPick(pick: LinkPick | null): void {
  try {
    if (pick) sessionStorage.setItem(STORE, JSON.stringify(pick));
    else sessionStorage.removeItem(STORE);
  } catch {
    // Storage can be unavailable (private mode); the pick then lives in the event only.
  }
  window.dispatchEvent(new CustomEvent(LINK_PICK_EVENT, { detail: pick }));
}
