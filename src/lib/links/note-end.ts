import { db } from "@/lib/db";

// A link end that is an annotation or a note (SPEC.md §13): the document it
// stands in and, when it quotes words there, the quote's anchor. The end
// then paints on the quote like any link end; without a quote the end is
// the annotation or the note alone, in its document.

export type NoteEnd = {
  documentId: string;
  /** The quote the annotation or the note is anchored to; null = it quotes no words there. */
  anchor: {
    blockId: string;
    startOffset: number;
    endOffset: number;
    quotedText: string;
    prefix: string;
    suffix: string;
  } | null;
};

/** The end an annotation or a note makes. `documentId` names the document
    when the note quotes several. Null: no such note, or it stands in no
    document (a note of the project as a whole). */
export async function noteEnd(noteId: string, documentId?: string): Promise<NoteEnd | null> {
  const note = await db.note.findUnique({
    where: { id: noteId },
    select: {
      documentId: true,
      sources: {
        orderBy: { id: "asc" },
        select: {
          documentId: true,
          blockId: true,
          startOffset: true,
          endOffset: true,
          quotedText: true,
          prefix: true,
          suffix: true,
          orphaned: true,
          layer: true,
          startTime: true,
          region: true,
        },
      },
    },
  });
  if (!note) return null;
  const inDocument = note.sources.filter((s) => s.documentId !== null && (!documentId || s.documentId === documentId));
  const target = documentId ?? inDocument[0]?.documentId ?? note.documentId;
  if (!target) return null;
  if (documentId && inDocument.length === 0 && note.documentId !== documentId) return null;
  const quote = inDocument.find(
    (s) =>
      s.documentId === target &&
      !s.orphaned &&
      s.layer === null &&
      s.startTime === null &&
      s.region === null &&
      s.endOffset > s.startOffset,
  );
  return {
    documentId: target,
    anchor: quote
      ? {
          blockId: quote.blockId,
          startOffset: quote.startOffset,
          endOffset: quote.endOffset,
          quotedText: quote.quotedText,
          prefix: quote.prefix,
          suffix: quote.suffix,
        }
      : null,
  };
}
