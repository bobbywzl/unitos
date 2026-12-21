import { db } from "@/lib/db";
import { annotationKind } from "@/lib/annotations/kind";
import { clipWords, markdownPreview } from "@/lib/markdown-preview";
import type { LinkEndChoice } from "@/lib/types";

// The annotations and the notes of a project that can be a link end
// (SPEC.md §13), by the document each stands in: what the links panel lists
// under Add link, and what the assistant reads when a command asks for
// links (SPEC.md §22). Read-only. Only this project's annotations and notes
// are read: a document shared with another account's project never shows
// that account's words.

/** The words an annotation or a note shows in a list. */
const CHOICE_CHARS = 300;
const QUOTE_CHARS = 160;

/** A note's words without the quotes it holds (the quote lines of its
    markdown). The whole text when the note is only quotes. */
export function ownWords(content: string): string {
  const own = content
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n");
  return own.trim() ? own : content;
}

/** The annotations and the notes of the project that stand in the documents
    named: each one once per document it quotes, or under the document it
    was written in when it quotes none. What the reader wrote first, then a
    tool's output, newest first in each, `perDocument` at the most for a
    document. Left out: a rejected or pending note, a side chat,
    an assistant conversation (its text is a transcript), a resolved
    comment, and a highlight that is only its quote. */
export async function projectLinkEnds(
  notebookId: string,
  documentIds: string[],
  perDocument: number,
): Promise<LinkEndChoice[]> {
  if (documentIds.length === 0) return [];
  const notes = await db.note.findMany({
    where: {
      section: { notebookId },
      status: "ACCEPTED",
      sideChatOfId: null,
      resolvedById: null,
      OR: [{ documentId: { in: documentIds } }, { sources: { some: { documentId: { in: documentIds } } } }],
    },
    orderBy: { createdAt: "desc" },
    take: 2000,
    select: {
      id: true,
      content: true,
      color: true,
      derivationType: true,
      documentId: true,
      section: { select: { hidden: true } },
      sources: {
        orderBy: { id: "asc" },
        select: {
          documentId: true,
          blockId: true,
          startOffset: true,
          endOffset: true,
          quotedText: true,
          orphaned: true,
          layer: true,
          startTime: true,
          region: true,
        },
      },
    },
  });
  // The reader's own words before a tool's output, newest first in each:
  // a document's places go to what the reader wrote.
  const written = (note: { derivationType: string | null }) => note.derivationType === null || note.derivationType === "VOICE";
  notes.sort((a, b) => Number(written(b)) - Number(written(a)));
  const inReach = new Set(documentIds);
  const count = new Map<string, number>();
  const out: LinkEndChoice[] = [];
  for (const note of notes) {
    const kind = note.section.hidden ? annotationKind(note) : "note";
    if (kind === "assistant") continue;
    const text = clipWords(markdownPreview(ownWords(note.content)), CHOICE_CHARS);
    if (!text.trim()) continue;
    // The documents the note stands in: those it quotes, else the one it
    // was written in.
    const quoted = [...new Set(note.sources.flatMap((s) => (s.documentId ? [s.documentId] : [])))];
    const homes = quoted.length > 0 ? quoted : note.documentId ? [note.documentId] : [];
    for (const documentId of homes) {
      if (!inReach.has(documentId)) continue;
      // The quote the end paints on: the one lib/links/note-end.ts reads.
      const quote = note.sources.find(
        (s) =>
          s.documentId === documentId &&
          !s.orphaned &&
          s.layer === null &&
          s.startTime === null &&
          s.region === null &&
          s.endOffset > s.startOffset,
      );
      // A highlight that is only its quote says nothing more than the quote.
      if (kind === "highlight" && quote && note.content.trim() === quote.quotedText.trim()) continue;
      const n = count.get(documentId) ?? 0;
      if (n >= perDocument) continue;
      count.set(documentId, n + 1);
      out.push({
        id: note.id,
        documentId,
        kind,
        written: written(note),
        color: note.color,
        text,
        quote: quote ? clipWords(quote.quotedText, QUOTE_CHARS) : null,
        blockId: quote?.blockId ?? null,
      });
    }
  }
  return out;
}
