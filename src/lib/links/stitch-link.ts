// A Stitch link in code (SPEC.md §22): the link from a part of a generated
// document to the passage the part came from. Stitch makes it with the page
// and nobody accepted it, so it is a recommended link: the graph draws and
// lists it with the recommended links, and Accept makes it a link
// (`acceptedAt`). Its row keeps `recommended: false`, so a generated
// document's quote still opens where it came from, and the text draws it
// lighter than the reader's own links (lib/links/stitch-links-shown.ts).

/** The link is a Stitch link. `fromGenerated`: its from document is a
    generated document. A link the reader drew from a generated document is
    not one: it carries a reason, an annotation or a note, or the document as
    a whole. A link a reader accepted is not one. A link a reader drew from a
    passage of a generated document with no reason reads as one: the row
    holds nothing that tells them apart. */
export function isStitchLink(
  link: {
    recommended: boolean;
    reason: string | null;
    fromNoteId: string | null;
    toNoteId: string | null;
    fromWhole: boolean;
    acceptedAt: Date | null;
  },
  fromGenerated: boolean,
): boolean {
  return (
    fromGenerated &&
    !link.recommended &&
    !link.acceptedAt &&
    !link.reason &&
    !link.fromNoteId &&
    !link.toNoteId &&
    !link.fromWhole
  );
}
