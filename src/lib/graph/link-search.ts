import { snippetOf } from "@/lib/graph/search";
import type { GraphEdge, GraphEdgeLink } from "@/lib/types";

// Link search (SPEC.md §22): the field in the graph's head. What is typed is
// matched, as typed, against the project's links alone — a link's
// description, its link title, the quote at each end, and the annotations
// and notes at each end. Never the documents' text. Lexical: every word
// typed must be in the link, in any order, whatever the case; the words may
// stand in different fields of the one link. No model runs and no route is
// asked: the graph already holds every link.

export type LinkSearchHit = { link: GraphEdgeLink; snippet: string };

/** The words of a link search, lower case. */
export function linkSearchWords(query: string): string[] {
  return [...new Set(query.trim().toLowerCase().split(/\s+/).filter(Boolean))];
}

/** A link's words, a field each: the description first, the quotes next. */
function fieldsOf(link: GraphEdgeLink): string[] {
  return [
    link.reason,
    link.title,
    link.quotedText,
    link.toQuotedText,
    ...[...link.fromNotes, ...link.toNotes].map((n) => n.text),
  ].filter((f): f is string => Boolean(f?.trim()));
}

/** Every link that holds the words: the links first, then the recommended
    links. The row shows the field that holds the most of the words. */
export function searchLinks(edges: GraphEdge[], words: string[]): LinkSearchHit[] {
  if (words.length === 0) return [];
  const hits: LinkSearchHit[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    for (const link of edge.links) {
      if (seen.has(link.id)) continue;
      seen.add(link.id);
      const fields = fieldsOf(link).map((text) => ({ text, lower: text.toLowerCase() }));
      if (!words.every((w) => fields.some((f) => f.lower.includes(w)))) continue;
      let shown = fields[0];
      let most = -1;
      for (const field of fields) {
        const held = words.filter((w) => field.lower.includes(w)).length;
        if (held > most) {
          most = held;
          shown = field;
        }
      }
      hits.push({ link, snippet: snippetOf(shown.text, words.filter((w) => shown.lower.includes(w))) });
    }
  }
  return [...hits.filter((h) => !h.link.recommended), ...hits.filter((h) => h.link.recommended)];
}
