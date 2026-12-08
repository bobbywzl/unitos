// A Stitch link (SPEC.md §22): the link from a part of a generated document
// to the passage the part came from. Stitch makes it with the page, nobody
// accepts it, and a page makes many. So it draws apart from the reader's own
// links, lighter, and the reader can hide it (lib/links/stitch-links-shown.ts).

/** The link is a Stitch link. `fromGenerated`: its from document is a
    generated document. A link the reader drew from a generated document is
    not one: it carries a reason, an annotation or a note, or the document as
    a whole. A link a reader drew from a passage of a generated document with
    no reason reads as one: the row holds nothing that tells them apart. */
export function isStitchLink(
  link: { recommended: boolean; reason: string | null; fromNoteId: string | null; toNoteId: string | null; fromWhole: boolean },
  fromGenerated: boolean,
): boolean {
  return (
    fromGenerated && !link.recommended && !link.reason && !link.fromNoteId && !link.toNoteId && !link.fromWhole
  );
}
