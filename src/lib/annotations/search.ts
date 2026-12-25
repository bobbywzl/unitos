// The search of the Annotations tab (SPEC.md §6): plain text, no model. An
// annotation matches when its text, the words it is anchored to, a turn of
// its conversation, or a reply under it holds the words typed, in any case.
// A query starting with "#" looks for the annotation's id, as in the notes.

import type { AnnotationItem, LinkIn, LinkOut } from "@/lib/types";
import { stripSimplifyMarkers } from "@/lib/sentences";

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
