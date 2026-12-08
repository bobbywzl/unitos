// The cards open over the article, kept across a full page load. An AI tool
// refreshes the page after its answer lands, and a new deploy turns that
// refresh into a full page load: the card the reader was in, and the full
// conversation view over it, closed under them (reader report). The tab
// keeps which stored cards are open and which one is read whole, per
// document, as it keeps the reading position; the reader opens them again
// once their marks are painted. A document left by a click forgets its
// cards: only a load of the page brings them back.

export type OpenCardKind = "assistant" | "explain" | "simplify";
export type OpenCards = {
  /** The stored annotation each open card shows, by the card's kind. */
  cards: { kind: OpenCardKind; noteId: string }[];
  /** The card read whole in the full conversation view. */
  view: OpenCardKind | null;
};

const KINDS: readonly string[] = ["assistant", "explain", "simplify"];
const key = (documentId: string) => `unitos-open-cards:${documentId}`;

export function readOpenCards(documentId: string): OpenCards | null {
  try {
    const raw = sessionStorage.getItem(key(documentId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const { cards, view } = parsed as { cards?: unknown; view?: unknown };
    if (!Array.isArray(cards)) return null;
    const kept = cards.filter(
      (c): c is { kind: OpenCardKind; noteId: string } =>
        !!c && typeof c === "object" && KINDS.includes((c as { kind?: unknown }).kind as string) && typeof (c as { noteId?: unknown }).noteId === "string",
    );
    if (kept.length === 0) return null;
    return { cards: kept, view: typeof view === "string" && kept.some((c) => c.kind === view) ? (view as OpenCardKind) : null };
  } catch {
    return null; // storage unavailable: nothing kept
  }
}

export function writeOpenCards(documentId: string, open: OpenCards | null): void {
  try {
    if (open && open.cards.length > 0) sessionStorage.setItem(key(documentId), JSON.stringify(open));
    else sessionStorage.removeItem(key(documentId));
  } catch {
    // storage unavailable: nothing to keep
  }
}

// The Extract page across a full page load, the same way: which extraction
// it shows (null is the ask view), per document, or per project for the
// project's Extract page.
const extractKey = (scope: string) => `unitos-open-extract:${scope}`;

/** The kept Extract page: its extraction's id, null for the ask view; undefined when none was open. */
export function readOpenExtract(scope: string): string | null | undefined {
  try {
    const raw = sessionStorage.getItem(extractKey(scope));
    if (raw === null) return undefined;
    return raw === "" ? null : raw;
  } catch {
    return undefined;
  }
}

export function writeOpenExtract(scope: string, shown: string | null | undefined): void {
  try {
    if (shown === undefined) sessionStorage.removeItem(extractKey(scope));
    else sessionStorage.setItem(extractKey(scope), shown ?? "");
  } catch {
    // storage unavailable: nothing to keep
  }
}

// A surface that is open or closed and nothing more (the graph, the Stitch
// box), kept the same way by its name.
const flagKey = (name: string) => `unitos-open:${name}`;

export function readOpenFlag(name: string): boolean {
  try {
    return sessionStorage.getItem(flagKey(name)) === "1";
  } catch {
    return false;
  }
}

export function writeOpenFlag(name: string, open: boolean): void {
  try {
    if (open) sessionStorage.setItem(flagKey(name), "1");
    else sessionStorage.removeItem(flagKey(name));
  } catch {
    // storage unavailable: nothing to keep
  }
}
