import type { GraphEdge, GraphEdgeLink, GraphNode } from "@/lib/types";

// The graph assistant's search (SPEC.md §22): what the reader types in the
// assistant's box is matched, as typed, against the project — the documents'
// titles, the links (description, link title, the passage at each end), and
// the documents' text. Lexical: every word typed must be in the text, in any
// order, whatever the case. No model runs. Titles and links are matched in
// the browser from what the graph already holds; the documents' text is
// matched by the route (`GET /api/notebooks/[notebookId]/search`).

/** The words a search needs before it runs. */
export const SEARCH_MIN_CHARS = 2;
/** Past this the box holds a message for the assistant, not a search. */
export const SEARCH_MAX_CHARS = 80;
export const SEARCH_MAX_WORDS = 6;
const SNIPPET_CHARS = 150;
const TITLE_HITS = 5;
const LINK_HITS = 6;

/** A passage of a document that holds the words: the route's answer. */
export type TextHit = { blockId: string; documentId: string; title: string; snippet: string };
export type LinkHit = { link: GraphEdgeLink; snippet: string };
export type SearchHits = { documents: GraphNode[]; links: LinkHit[] };

/** The words of a search, lower case. Empty when the text is not a search:
    too short, or as long as a message. */
export function searchWords(query: string): string[] {
  const text = query.trim();
  if (text.length < SEARCH_MIN_CHARS || text.length > SEARCH_MAX_CHARS) return [];
  const words = [...new Set(text.toLowerCase().split(/\s+/).filter(Boolean))];
  return words.length > SEARCH_MAX_WORDS ? [] : words;
}

export function holdsWords(text: string, words: string[]): boolean {
  const lower = text.toLowerCase();
  return words.every((w) => lower.includes(w));
}

/** The text around its first matched word, cut to one row. */
export function snippetOf(text: string, words: string[]): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= SNIPPET_CHARS) return flat;
  const lower = flat.toLowerCase();
  const first = Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0), flat.length);
  let start = Math.max(0, Math.min(first - 40, flat.length - SNIPPET_CHARS));
  // Start at a word.
  if (start > 0) {
    const space = flat.indexOf(" ", start);
    if (space >= 0 && space < first) start = space + 1;
  }
  const end = Math.min(flat.length, start + SNIPPET_CHARS);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

/** A row's text in runs, the matched words marked. */
export function markWords(text: string, words: string[]): { text: string; match: boolean }[] {
  if (words.length === 0) return [{ text, match: false }];
  const lower = text.toLowerCase();
  const runs: { text: string; match: boolean }[] = [];
  let at = 0;
  while (at < text.length) {
    let next = -1;
    let length = 0;
    for (const w of words) {
      const i = lower.indexOf(w, at);
      if (i >= 0 && (next < 0 || i < next || (i === next && w.length > length))) {
        next = i;
        length = w.length;
      }
    }
    if (next < 0) break;
    if (next > at) runs.push({ text: text.slice(at, next), match: false });
    runs.push({ text: text.slice(next, next + length), match: true });
    at = next + length;
  }
  if (at < text.length) runs.push({ text: text.slice(at), match: false });
  return runs;
}

/** The documents whose title holds the words, and the links whose
    description, link title, or passages hold them. */
export function searchGraph(nodes: GraphNode[], edges: GraphEdge[], words: string[]): SearchHits {
  if (words.length === 0) return { documents: [], links: [] };
  const documents = nodes.filter((n) => holdsWords(n.title, words)).slice(0, TITLE_HITS);
  const links: LinkHit[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    for (const link of edge.links) {
      if (seen.has(link.id)) continue;
      seen.add(link.id);
      const fields = [link.reason, link.title, link.quotedText, link.toQuotedText].filter((f): f is string => Boolean(f));
      // One field holds every word: words split over the link's two
      // passages are not a match. That field shows in the row.
      const shown = fields.find((f) => holdsWords(f, words));
      if (!shown) continue;
      links.push({ link, snippet: snippetOf(shown, words) });
    }
  }
  return { documents, links: links.slice(0, LINK_HITS) };
}
