// The search of the Annotations tab (SPEC.md §6): plain text, no model. An
// annotation matches when its text, the words it is anchored to, a turn of
// its conversation, or a reply under it holds the words typed, in any case.
// A query starting with "#" looks for the annotation's id, as in the notes.

import type { AnnotationItem, LinkIn, LinkOut } from "@/lib/types";
import { stripSimplifyMarkers } from "@/lib/sentences";
import { holdsWords, snippetOf } from "@/lib/graph/search";

/** The texts of an annotation a search reads, the annotation's own first. */
export function annotationTexts(a: AnnotationItem): string[] {
  return [
    a.kind === "simplify" ? stripSimplifyMarkers(a.content) : a.content,
    a.quotedText ?? "",
    ...a.conversation.map((turn) => turn.content),
    ...a.replies.map((reply) => reply.content),
  ];
}

export function annotationMatches(a: AnnotationItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  if (needle.startsWith("#")) return a.id.toLowerCase().includes(needle.slice(1));
  return annotationTexts(a).some((text) => text.toLowerCase().includes(needle));
}

/** A link matches by its two passages, what it is about, the other
    document's title, or a reply under it. */
export function linkMatches(link: LinkOut | LinkIn, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  if (needle.startsWith("#")) return false;
  const texts =
    "toTitle" in link
      ? [link.quotedText, link.targetQuotedText, link.reason, link.toTitle]
      : [link.quotedText, link.hereQuotedText, link.reason, link.fromTitle];
  return [...texts, ...link.replies.map((reply) => reply.content)].some((text) => text?.toLowerCase().includes(needle));
}

// The search of the annotations full page (SPEC.md §6): every word typed
// must be in the annotation, in any order, in any case. The words can stand
// in different texts of the one annotation: its gist, its text, the words it
// is anchored to, a turn of its conversation, a reply under it.

/** The words of a search, lower case, each once. */
export function annotationSearchWords(query: string): string[] {
  return [...new Set(query.trim().toLowerCase().split(/\s+/).filter(Boolean))];
}

/** Null: the annotation does not hold every word. Else the text a tile
    shows for the match: the gist when it holds a word, else the text that
    holds the most words, cut around the first one. */
export function annotationHit(a: AnnotationItem, query: string): string | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  if (needle.startsWith("#")) return a.id.toLowerCase().includes(needle.slice(1)) ? "" : null;
  const words = annotationSearchWords(query);
  const texts = [a.gist ?? "", ...annotationTexts(a)].filter(Boolean);
  if (!holdsWords(texts.join("\n"), words)) return null;
  const held = (text: string) => words.filter((w) => text.toLowerCase().includes(w)).length;
  let best = texts[0] ?? "";
  for (const text of texts) if (held(text) > held(best)) best = text;
  return snippetOf(best.replace(/[*_~`#>]+/g, ""), words);
}
