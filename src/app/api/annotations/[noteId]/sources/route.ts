import { NextResponse } from "next/server";
import { z } from "zod";
import { anchorInputSchema, documentBlocks, passageSources, resolvePassage, segmentsSchema } from "@/lib/anchors/passage";
import { bumpNotebook, noteAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { parseBody } from "@/lib/validate";

const addSchema = z.object({
  documentId: z.string().min(1),
  anchor: anchorInputSchema,
  segments: segmentsSchema,
});

// More words for a highlight or a comment (SPEC.md §5, Passages): the reader
// opened its card, held Ctrl or ⌘, and selected words that need not touch
// the annotation's own. Each segment becomes one more source of the note. No
// stored source is changed or removed: a segment that lies inside one of the
// note's sources adds nothing, and a typed comment stays as it is.
export async function POST(req: Request, ctx: { params: Promise<{ noteId: string }> }) {
  const t = await serverT();
  const { noteId } = await ctx.params;
  const { data, error } = await parseBody(req, addSchema);
  if (error) return error;
  const access = await noteAccess(noteId, "editor");
  if (access instanceof NextResponse) return access;

  const note = await db.note.findUnique({
    where: { id: noteId },
    include: { section: { select: { hidden: true, notebookId: true } }, sources: true },
  });
  // A highlight or a comment alone: a tool's annotation keeps the passage it read.
  if (!note || !note.section.hidden || note.derivationType !== null) {
    return NextResponse.json({ error: t("api.noteNotFound") }, { status: 404 });
  }
  const attachment = await db.notebookDocument.findUnique({
    where: { notebookId_documentId: { notebookId: note.section.notebookId, documentId: data.documentId } },
  });
  if (!attachment) {
    return NextResponse.json({ error: t("api.documentNotAttachedToCorpus") }, { status: 404 });
  }

  const passage = resolvePassage(await documentBlocks(data.documentId), data.anchor, data.segments);
  if (passage.length === 0) {
    return NextResponse.json({ error: t("api.anchorNotResolvedInDocument") }, { status: 400 });
  }
  const fresh = passage.filter(
    (segment) =>
      !note.sources.some(
        (s) =>
          s.documentId === data.documentId &&
          s.blockId === segment.blockId &&
          !s.orphaned &&
          s.layer === null &&
          s.region === null &&
          s.startOffset <= segment.startOffset &&
          s.endOffset >= segment.endOffset,
      ),
  );
  if (fresh.length > 0) {
    // A highlight with no comment stores its quote as its content
    // (lib/annotations/passage.ts): the quote grows with the segments, so the
    // content is the new quote. A typed comment is never changed.
    const blocks = await documentBlocks(data.documentId);
    const order = new Map(blocks.map((b, i) => [b.id, i]));
    const quoteOf = (segments: { blockId: string; startOffset: number; quotedText: string }[]) =>
      [...segments]
        .sort((a, b) => (order.get(a.blockId) ?? 0) - (order.get(b.blockId) ?? 0) || a.startOffset - b.startOffset)
        .map((segment) => segment.quotedText)
        .join("\n\n")
        .slice(0, 5000);
    const here = note.sources.filter((s) => s.documentId === data.documentId);
    const pure =
      note.color !== null &&
      (note.content === quoteOf(here) || note.sources.some((s) => s.quotedText === note.content));
    await db.$transaction([
      db.source.createMany({
        data: passageSources(data.documentId, fresh).map((source) => ({ ...source, noteId })),
      }),
      ...(pure && here.length === note.sources.length
        ? [db.note.update({ where: { id: noteId }, data: { content: quoteOf([...here, ...fresh]), gist: null } })]
        : []),
    ]);
    await bumpNotebook(note.section.notebookId);
  }
  const sources = await db.source.findMany({ where: { noteId } });
  return NextResponse.json({ id: noteId, sources }, { status: fresh.length > 0 ? 201 : 200 });
}
