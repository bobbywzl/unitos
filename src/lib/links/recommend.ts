import { db } from "@/lib/db";
import { mentionedDocuments } from "@/lib/links/mention";

// Recommended links from mentions (SPEC.md §13): when the words a reader
// wrote in a comment, on a highlight, or in a note name another document of
// the project by its title (lib/links/mention.ts), a recommended link is
// made from the passage the annotation or the note quotes, with the
// annotation or the note, to that document as a whole. It is a DocLink with
// recommended: true like every proposal: it paints nowhere until Accept.
// A proposal the reader dismissed, or accepted and removed, is not made
// again (LinkDismissal). Nothing here writes to a note or an annotation.

/** A recommended link a write just made: what the reader is asked about. */
export type MentionLink = {
  id: string;
  toDocumentId: string;
  toTitle: string;
  quotedText: string;
};

type NoteRow = {
  id: string;
  content: string;
  createdById: string | null;
  documentId: string | null;
  derivationType: string | null;
  sideChatOfId: string | null;
  status: string;
  sources: {
    documentId: string | null;
    blockId: string;
    startOffset: number;
    endOffset: number;
    quotedText: string;
    prefix: string;
    suffix: string;
    orphaned: boolean;
    layer: string | null;
    startTime: number | null;
    region: unknown;
  }[];
};

const NOTE_SELECT = {
  id: true,
  content: true,
  createdById: true,
  documentId: true,
  derivationType: true,
  sideChatOfId: true,
  status: true,
  sources: {
    orderBy: { id: "asc" as const },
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
};

/** The words the reader wrote: the note's text without the quotes it holds
    (the quote lines of the markdown, and a highlight's own quote), so a
    title in the article's words is never a mention. */
function ownWords(note: NoteRow): string {
  // A highlight with no words typed on it is its quote and nothing more.
  const whole = note.content.trim();
  if (
    note.sources.some((s) => s.quotedText.trim() === whole) ||
    note.sources.map((s) => s.quotedText).join("\n\n").trim() === whole
  ) {
    return "";
  }
  let text = note.content
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n");
  for (const source of note.sources) {
    if (source.quotedText.length >= 12) text = text.split(source.quotedText).join(" ");
  }
  return text;
}

async function proposeForNotes(notebookId: string, notes: NoteRow[]): Promise<MentionLink[]> {
  if (notes.length === 0) return [];
  const attached = await db.notebookDocument.findMany({
    where: { notebookId },
    select: { document: { select: { id: true, title: true } } },
  });
  const documents = attached.map((a) => a.document);
  if (documents.length < 2) return [];
  const titleOf = new Map(documents.map((d) => [d.id, d.title]));
  const noteIds = notes.map((n) => n.id);
  const [links, linksToNotes, dismissals] = await Promise.all([
    db.docLink.findMany({
      where: { fromNoteId: { in: noteIds } },
      select: { id: true, fromNoteId: true, toDocumentId: true, recommended: true },
    }),
    // A link the reader made from that document to the note already joins the two.
    db.docLink.findMany({
      where: { toNoteId: { in: noteIds } },
      select: { toNoteId: true, fromDocumentId: true },
    }),
    db.linkDismissal.findMany({ where: { noteId: { in: noteIds } }, select: { noteId: true, toDocumentId: true } }),
  ]);
  const made: MentionLink[] = [];
  for (const note of notes) {
    // Words a person wrote: a tool's output and a side chat mention nothing.
    const written = note.derivationType === null && note.sideChatOfId === null && note.status !== "REJECTED";
    // The from end: the first quote of the note that is words in a document
    // of the project.
    const from = note.sources.find(
      (s) =>
        s.documentId !== null &&
        titleOf.has(s.documentId) &&
        !s.orphaned &&
        s.layer === null &&
        s.startTime === null &&
        s.region === null &&
        s.endOffset > s.startOffset,
    );
    const own = new Set([note.documentId, ...note.sources.map((s) => s.documentId)]);
    const mentioned =
      written && from
        ? mentionedDocuments(
            ownWords(note),
            documents.filter((d) => !own.has(d.id)),
          )
        : [];
    const held = links.filter((l) => l.fromNoteId === note.id);
    // A recommended link whose mention the reader took out of the text goes:
    // it was a proposal, never history.
    const stale = held.filter((l) => l.recommended && !mentioned.includes(l.toDocumentId));
    if (stale.length > 0) await db.docLink.deleteMany({ where: { id: { in: stale.map((l) => l.id) }, recommended: true } });
    if (!from || !from.documentId) continue;
    for (const toDocumentId of mentioned) {
      if (held.some((l) => l.toDocumentId === toDocumentId)) continue;
      if (linksToNotes.some((l) => l.toNoteId === note.id && l.fromDocumentId === toDocumentId)) continue;
      if (dismissals.some((d) => d.noteId === note.id && d.toDocumentId === toDocumentId)) continue;
      const link = await db.docLink.create({
        data: {
          recommended: true,
          createdById: note.createdById,
          fromDocumentId: from.documentId,
          fromBlockId: from.blockId,
          startOffset: from.startOffset,
          endOffset: from.endOffset,
          quotedText: from.quotedText,
          prefix: from.prefix,
          suffix: from.suffix,
          fromNoteId: note.id,
          toDocumentId,
        },
        select: { id: true },
      });
      made.push({ id: link.id, toDocumentId, toTitle: titleOf.get(toDocumentId) ?? "", quotedText: from.quotedText });
    }
  }
  return made;
}

/** The recommended links one annotation's or note's text asks for, made
    now. Never throws: a failed proposal is no reason to fail the write that
    carried the words. */
export async function recommendMentionLinks(noteId: string): Promise<MentionLink[]> {
  try {
    const note = await db.note.findUnique({
      where: { id: noteId },
      select: { ...NOTE_SELECT, section: { select: { notebookId: true } } },
    });
    if (!note) return [];
    return await proposeForNotes(note.section.notebookId, [note]);
  } catch (err) {
    console.error("recommendMentionLinks failed", err);
    return [];
  }
}

/** The same for every annotation and note of a project: the ones written
    before mentions proposed links. Returns how many links were proposed. */
export async function recommendMentionLinksInProject(notebookId: string): Promise<number> {
  const notes = await db.note.findMany({
    where: {
      section: { notebookId },
      status: { not: "REJECTED" },
      derivationType: null,
      sideChatOfId: null,
      sources: { some: {} },
    },
    select: NOTE_SELECT,
  });
  return (await proposeForNotes(notebookId, notes)).length;
}

/** A link from an annotation or a note is gone at the reader's word: the
    same proposal is not made again. */
export async function rememberDismissal(link: { fromNoteId: string | null; toDocumentId: string }): Promise<void> {
  if (!link.fromNoteId) return;
  await db.linkDismissal.upsert({
    where: { noteId_toDocumentId: { noteId: link.fromNoteId, toDocumentId: link.toDocumentId } },
    create: { noteId: link.fromNoteId, toDocumentId: link.toDocumentId },
    update: {},
  });
}
