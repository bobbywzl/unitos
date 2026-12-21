import { NextResponse } from "next/server";
import { z } from "zod";
import { documentBlocks, resolveAnchor, type ResolvedAnchor } from "@/lib/anchors/resolve";
import { bumpDocument, documentAccess, noteAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { noteEnd } from "@/lib/links/note-end";
import { parseBody } from "@/lib/validate";

const anchorSchema = z.object({
  blockId: z.string().min(1),
  startOffset: z.number().int().min(0),
  endOffset: z.number().int().min(0),
  quotedText: z.string().min(1).max(10_000),
  prefix: z.string().max(64),
  suffix: z.string().max(64),
});

const createSchema = z.object({
  // Absent with fromNoteId: the document the note stands in, else the other
  // end's document, else the project's first document.
  fromDocumentId: z.string().min(1).optional(),
  // Absent with toNoteId: the document the annotation or the note stands in.
  toDocumentId: z.string().min(1).optional(),
  // The annotation or the note at an end (SPEC.md §13). fromNoteId: the from
  // end is the quote plus it. toNoteId: the to end is it, with the words it
  // quotes when it quotes any — the server reads them from the note.
  fromNoteId: z.string().min(1).optional(),
  toNoteId: z.string().min(1).optional(),
  // The words selected inside the from note, when the link started on them.
  fromNoteQuote: z.string().trim().min(1).max(2000).optional(),
  // The from end. Absent = a link drawn in the graph, document to document:
  // it anchors on the from document's first block with words (its title, as
  // a rule), whole, so the link paints there in the reader.
  anchor: anchorSchema.optional(),
  toAnchor: anchorSchema.optional(), // the other end; absent = document-level link
  reason: z.string().max(2000).optional(),
});

// Link a text range in one document to another document. Recorded as a LINK_ADD
// edit so the Edits panel shows it.
export async function POST(req: Request) {
  const t = await serverT();
  const { data, error } = await parseBody(req, createSchema);
  if (error) return error;

  // A note end: the reader must be able to read the note, and the note
  // gives the end its document and its quote.
  if (!data.fromDocumentId && !data.fromNoteId) {
    return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });
  }
  if (data.fromNoteId && data.fromNoteId === data.toNoteId) {
    return NextResponse.json({ error: t("api.linkSelfTarget") }, { status: 400 });
  }
  let toEnd: Awaited<ReturnType<typeof noteEnd>> = null;
  if (data.toNoteId) {
    const gate = await noteAccess(data.toNoteId, "viewer");
    if (gate instanceof NextResponse) return gate;
    toEnd = await noteEnd(data.toNoteId, data.toDocumentId);
    // The named document is not one the note stands in.
    if (!toEnd && data.toDocumentId) return NextResponse.json({ error: t("api.linkNoteNoDocument") }, { status: 400 });
  }
  if (data.fromNoteId) {
    const gate = await noteAccess(data.fromNoteId, "viewer");
    if (gate instanceof NextResponse) return gate;
  }
  // A note that stands in no document (a note of the project as a whole) is
  // an end with the other end's document, else with the project's first
  // document: a link row always names a document at each end.
  const homes = new Map<string, string>();
  for (const noteId of [data.fromNoteId, data.toNoteId]) {
    if (!noteId) continue;
    const home = await db.note.findUnique({ where: { id: noteId }, select: { section: { select: { notebookId: true } } } });
    if (home) homes.set(noteId, home.section.notebookId);
  }
  let fromDocumentId = data.fromDocumentId;
  if (!fromDocumentId && data.fromNoteId) {
    fromDocumentId = (await noteEnd(data.fromNoteId))?.documentId ?? data.toDocumentId ?? toEnd?.documentId;
    if (!fromDocumentId) {
      const projectId = homes.get(data.fromNoteId);
      const first = projectId
        ? await db.notebookDocument.findFirst({
            where: { notebookId: projectId },
            orderBy: { document: { createdAt: "asc" } },
            select: { documentId: true },
          })
        : null;
      fromDocumentId = first?.documentId;
    }
  }
  if (!fromDocumentId) return NextResponse.json({ error: t("api.linkNoteNoDocument") }, { status: 400 });
  const toDocumentId = data.toDocumentId ?? toEnd?.documentId ?? (data.toNoteId ? fromDocumentId : undefined);
  const noteAnchor = toEnd?.anchor ?? null;
  if (!toDocumentId) return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });
  // An annotation or a note joins a link only inside its own project: the
  // from document is one of that project's documents.
  for (const noteId of [data.fromNoteId, data.toNoteId]) {
    if (!noteId) continue;
    const projectId = homes.get(noteId);
    const attached = projectId
      ? await db.notebookDocument.findUnique({
          where: { notebookId_documentId: { notebookId: projectId, documentId: fromDocumentId } },
          select: { documentId: true },
        })
      : null;
    if (!attached) return NextResponse.json({ error: t("api.documentNotAttachedToCorpus") }, { status: 404 });
  }

  if (fromDocumentId === toDocumentId && !data.toAnchor && !data.toNoteId) {
    return NextResponse.json({ error: t("api.linkSelfTarget") }, { status: 400 });
  }

  if (data.anchor && data.anchor.endOffset <= data.anchor.startOffset) {
    return NextResponse.json({ error: t("api.anchorOffsetsInvalid") }, { status: 400 });
  }

  const fromDocument = await db.document.findUnique({ where: { id: fromDocumentId } });
  if (!fromDocument) return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });
  const access = await documentAccess(fromDocumentId, "editor");
  if (access instanceof NextResponse) return access;

  // Both ends resolve through the ladder (SPEC.md §5): block id and offsets,
  // then the quote inside the block, then the quote across the document — a
  // re-parse gives every block a new id while an open reader still sends the
  // old ones. Provenance is non-negotiable (SPEC.md §1): the stored quote is
  // the text at the stored offsets, or the anchor is rejected.
  const fromBlocks = await documentBlocks(fromDocumentId);
  let fromAnchor = data.anchor;
  // A link started on an annotation or a note: its quote is the from end.
  if (!fromAnchor && data.fromNoteId) {
    fromAnchor = (await noteEnd(data.fromNoteId, fromDocumentId))?.anchor ?? undefined;
  }
  const fromWhole = !fromAnchor;
  if (!fromAnchor) {
    const first = fromBlocks.find((b) => b.text.trim() !== "");
    if (!first) return NextResponse.json({ error: t("api.linkNoText") }, { status: 400 });
    fromAnchor = {
      blockId: first.id,
      startOffset: 0,
      endOffset: first.text.length,
      quotedText: first.text,
      prefix: "",
      suffix: "",
    };
  }
  const anchor = resolveAnchor(fromBlocks, fromAnchor);
  if (!anchor) {
    return NextResponse.json({ error: t("api.anchorNotResolvedInDocument") }, { status: 400 });
  }

  let toAnchor: ResolvedAnchor | null = null;
  if (data.toAnchor) {
    if (data.toAnchor.endOffset <= data.toAnchor.startOffset) {
      return NextResponse.json({ error: t("api.anchorOffsetsInvalid") }, { status: 400 });
    }
    toAnchor = resolveAnchor(await documentBlocks(toDocumentId), data.toAnchor);
    if (!toAnchor) {
      return NextResponse.json({ error: t("api.anchorNotResolvedInDocument") }, { status: 400 });
    }
  } else if (noteAnchor) {
    // The note's quote that no longer resolves leaves the end the note alone.
    toAnchor = resolveAnchor(await documentBlocks(toDocumentId), noteAnchor);
  }

  const toDocument = await db.document.findUnique({ where: { id: toDocumentId } });
  if (!toDocument) return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });

  const link = await db.$transaction(async (tx) => {
    const created = await tx.docLink.create({
      data: {
        createdById: access.user.id,
        reason: data.reason?.trim() || null,
        fromDocumentId: fromDocumentId,
        fromBlockId: anchor.blockId,
        startOffset: anchor.startOffset,
        endOffset: anchor.endOffset,
        quotedText: anchor.quotedText,
        prefix: anchor.prefix,
        suffix: anchor.suffix,
        toDocumentId,
        fromWhole,
        ...(data.fromNoteId ? { fromNoteId: data.fromNoteId } : {}),
        ...(data.toNoteId ? { toNoteId: data.toNoteId } : {}),
        ...(data.fromNoteId && data.fromNoteQuote ? { fromNoteQuote: data.fromNoteQuote } : {}),
        ...(toAnchor
          ? {
              toBlockId: toAnchor.blockId,
              toStartOffset: toAnchor.startOffset,
              toEndOffset: toAnchor.endOffset,
              toQuotedText: toAnchor.quotedText,
              toPrefix: toAnchor.prefix,
              toSuffix: toAnchor.suffix,
            }
          : {}),
      },
    });
    await tx.blockEdit.create({
      data: {
        documentId: fromDocumentId,
        blockId: anchor.blockId,
        kind: "LINK_ADD",
        meta: {
          linkId: created.id,
          toDocumentId,
          toTitle: toDocument.title,
          quotedText: anchor.quotedText,
        },
        userId: access.user.id,
      },
    });
    return created;
  });
  await bumpDocument(fromDocumentId);
  return NextResponse.json(link, { status: 201 });
}
