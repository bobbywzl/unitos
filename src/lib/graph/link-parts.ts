import type { GraphEdge, GraphEdgeLink } from "@/lib/types";

// The links panel's groups for one document (SPEC.md §13): the links by the
// part of this document they start or end in, and inside a part by the
// document at the other end.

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

export type PartGroup = {
  key: string;
  /** whole: the end is the document as a whole. start: before the first part. */
  kind: "whole" | "start" | "part";
  title: string | null;
  count: number;
  /** One entry per document at the other end, the most links first. */
  documents: { otherId: string; links: GraphEdgeLink[] }[];
};

/** A document's links by its parts, in reading order: the document as a
    whole first, then the words before the first part, then each part. A
    link inside the document lists under the part of its from end. */
export function groupByPart(nodeId: string, edges: GraphEdge[]): PartGroup[] {
  const groups = new Map<string, PartGroup & { order: number }>();
  for (const edge of edges) {
    if (edge.a !== nodeId && edge.b !== nodeId) continue;
    const otherId = edge.a === nodeId ? edge.b : edge.a;
    for (const link of edge.links) {
      const from = link.fromDocumentId === nodeId;
      const whole = from ? link.fromWhole : link.toQuotedText === null;
      const part = whole ? null : from ? link.fromPart : link.toPart;
      const kind = whole ? "whole" : part ? "part" : "start";
      const key = part ? `part:${part.order}` : kind;
      const group = groups.get(key) ?? {
        key,
        kind,
        title: part?.title ?? null,
        order: whole ? -2 : part ? part.order : -1,
        count: 0,
        documents: [],
      };
      const document = group.documents.find((d) => d.otherId === otherId);
      if (document) document.links.push(link);
      else group.documents.push({ otherId, links: [link] });
      group.count++;
      groups.set(key, group);
    }
  }
  return [...groups.values()]
    .sort((x, y) => x.order - y.order)
    .map((group) => ({
      key: group.key,
      kind: group.kind,
      title: group.title,
      count: group.count,
      documents: group.documents.sort((x, y) => y.links.length - x.links.length),
    }));
}

/** A document's links by the document at the other end alone, the most
    links first: the list of a document with no parts. */
export function groupByDocument(nodeId: string, edges: GraphEdge[]): PartGroup["documents"] {
  return edges
    .filter((e) => e.a === nodeId || e.b === nodeId)
    .map((e) => ({ otherId: e.a === nodeId ? e.b : e.a, links: e.links }))
    .sort((x, y) => y.links.length - x.links.length);
}
