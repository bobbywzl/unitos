import type { GraphEdge, GraphEdgeLink } from "@/lib/types";

// The links panel's groups for one document (SPEC.md §13): the links by the
// document at the other end, and inside a group in the reading order of this
// document, each run of links under the name of the part it sits in.

/** The part a link's end sits in: the part's title and where it starts. */
export type LinkPart = { title: string; order: number };

/** The part a block is in: the last part that starts at or before it. Null
    before the first part, and in a document with no parts. */
export function partAt(parts: LinkPart[], order: number): LinkPart | null {
  let found: LinkPart | null = null;
  for (const part of parts) {
    if (part.order > order) break;
    found = part;
  }
  return found;
}

/** Where in the panel's document a link's end sits. whole: the end is the
    document as a whole. start: before the first part, or the document has
    no parts. A link inside the document reads by its from end. */
export type LinkPlace = { kind: "whole" | "start" | "part"; title: string | null; order: number };

export function linkPlace(nodeId: string, link: GraphEdgeLink): LinkPlace {
  const from = link.fromDocumentId === nodeId;
  const whole = from ? link.fromWhole : link.toQuotedText === null;
  if (whole) return { kind: "whole", title: null, order: -2 };
  const part = from ? link.fromPart : link.toPart;
  return part ? { kind: "part", title: part.title, order: part.order } : { kind: "start", title: null, order: -1 };
}

export type DocumentGroup = { otherId: string; links: GraphEdgeLink[] };

/** A document's links that pass `keep`, by the document at the other end,
    the most links first. Inside a group the links stand in the reading order
    of the panel's document: the document as a whole, the words before the
    first part, then each part. */
export function groupByDocument(
  nodeId: string,
  edges: GraphEdge[],
  keep: (link: GraphEdgeLink) => boolean = () => true,
): DocumentGroup[] {
  return edges
    .filter((e) => e.a === nodeId || e.b === nodeId)
    .map((e) => ({
      otherId: e.a === nodeId ? e.b : e.a,
      links: e.links
        .filter(keep)
        .map((link, i) => ({ link, i, order: linkPlace(nodeId, link).order }))
        .sort((x, y) => x.order - y.order || x.i - y.i)
        .map((x) => x.link),
    }))
    .filter((g) => g.links.length > 0)
    .sort((x, y) => y.links.length - x.links.length);
}
