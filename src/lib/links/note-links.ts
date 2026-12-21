import { db } from "@/lib/db";
import { LINK_NOTE_PARAM } from "@/lib/links/end-note";
import { ownWords } from "@/lib/links/project-ends";
import { clipWords, markdownPreview } from "@/lib/markdown-preview";
import type { NoteLinkView } from "@/lib/types";

// The links of each note, as the note's card lists them (SPEC.md §13): one
// row per link the note is an end of, with the other end's words and where
// it opens. Accepted links only. Only this project's annotations and notes
// are read: a document shared with another account's project never shows
// that account's words.

const WORDS = 80;

export type LinkedNoteRow = {
  id: string;
  content: string;
  documentId: string | null;
  /** The note is an annotation (its section is the hidden one). */
  annotation: boolean;
  sources: { documentId: string | null }[];
};

export async function noteLinksOf(
  notebookId: string,
  notes: LinkedNoteRow[],
  documentTitles: Map<string, string>,
): Promise<Map<string, NoteLinkView[]>> {
  const out = new Map<string, NoteLinkView[]>();
  if (notes.length === 0) return out;
  const byId = new Map(notes.map((n) => [n.id, n]));
  const ids = [...byId.keys()];
  const links = await db.docLink.findMany({
    where: { recommended: false, OR: [{ fromNoteId: { in: ids } }, { toNoteId: { in: ids } }] },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      fromDocumentId: true,
      toDocumentId: true,
      quotedText: true,
      toQuotedText: true,
      fromWhole: true,
      fromNoteId: true,
      toNoteId: true,
      fromNoteQuote: true,
    },
  });
  const words = (note: LinkedNoteRow) => clipWords(markdownPreview(ownWords(note.content)), WORDS);
  const push = (noteId: string, link: NoteLinkView) => {
    const list = out.get(noteId);
    if (list) list.push(link);
    else out.set(noteId, [link]);
  };
  /** The other end as a note of this project. */
  const noteEndView = (linkId: string, other: LinkedNoteRow, endDocumentId: string, quote: string | null): NoteLinkView => {
    const documentId = other.sources.find((s) => s.documentId)?.documentId ?? other.documentId ?? endDocumentId;
    return {
      id: linkId,
      kind: other.annotation ? "annotation" : "note",
      noteId: other.id,
      text: quote ? clipWords(quote, WORDS) : words(other),
      href: `/n/${notebookId}?doc=${documentId}&${LINK_NOTE_PARAM}=${other.annotation ? "a" : "n"}${other.id}`,
    };
  };
  /** The other end as a passage, or a document as a whole. */
  const passageView = (linkId: string, documentId: string, quote: string | null): NoteLinkView => ({
    id: linkId,
    kind: "document",
    noteId: null,
    text: quote ? clipWords(quote, WORDS) : (documentTitles.get(documentId) ?? ""),
    href: `/n/${notebookId}?doc=${documentId}${quote ? `&link=${linkId}` : ""}`,
  });
  for (const link of links) {
    const from = link.fromNoteId ? byId.get(link.fromNoteId) : undefined;
    const to = link.toNoteId ? byId.get(link.toNoteId) : undefined;
    if (from) {
      push(from.id, to ? noteEndView(link.id, to, link.toDocumentId, null) : passageView(link.id, link.toDocumentId, link.toQuotedText));
    }
    if (to) {
      push(
        to.id,
        from
          ? noteEndView(link.id, from, link.fromDocumentId, link.fromNoteQuote)
          : passageView(link.id, link.fromDocumentId, link.fromWhole ? null : link.quotedText),
      );
    }
  }
  return out;
}
