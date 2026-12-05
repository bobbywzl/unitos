// The origin of a quote on a generated document (SPEC.md §22). A quote of a
// page Stitch wrote links to the passage it copied. When that passage is the
// passage of an annotation or of a note — the reader's highlight, comment,
// explanation, or the quote of a note — the annotation or the note is the
// quote's origin: the link opens the document at the passage with the
// annotation open, or with the note open in the tray. A passage that carries
// neither opens as the passage alone.
//
// The origin is found when the link lands, from the anchors the document
// draws for this reader, so it is right for a page written before this rule,
// follows an anchor that healed, and never shows an annotation the reader
// cannot see.

export type OriginRange = { start: number; end: number };

export type OriginAnchor = OriginRange & {
  sourceId: string;
  noteId: string;
  /** True for an annotation; false for the quote of a note. */
  annotation: boolean;
};

export type LinkOrigin =
  | { kind: "annotation"; sourceId: string; noteId: string }
  | { kind: "note"; sourceId: string; noteId: string };

/** The anchor the quoted passage belongs to, or null when it belongs to none.
    `anchors` are the anchors of the passage's block. An anchor is the origin
    only when the two ranges share at least half of the shorter one: a
    highlight that touches the passage by a word is another passage. Among
    those, the anchor whose range is closest to the passage wins (the shared
    letters over the letters either covers); on a tie an annotation comes
    before a note, then the anchor that starts first. */
export function linkOrigin(passage: OriginRange, anchors: readonly OriginAnchor[]): LinkOrigin | null {
  const length = passage.end - passage.start;
  if (length <= 0) return null;
  let best: { anchor: OriginAnchor; score: number } | null = null;
  for (const anchor of anchors) {
    const own = anchor.end - anchor.start;
    if (own <= 0) continue;
    const shared = Math.min(passage.end, anchor.end) - Math.max(passage.start, anchor.start);
    if (shared <= 0 || shared * 2 < Math.min(length, own)) continue;
    const score = shared / (length + own - shared);
    if (
      !best ||
      score > best.score ||
      (score === best.score &&
        (Number(anchor.annotation) > Number(best.anchor.annotation) ||
          (anchor.annotation === best.anchor.annotation && anchor.start < best.anchor.start)))
    ) {
      best = { anchor, score };
    }
  }
  if (!best) return null;
  const { sourceId, noteId, annotation } = best.anchor;
  return { kind: annotation ? "annotation" : "note", sourceId, noteId };
}
