import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { documentBlocks, resolveAnchor } from "@/lib/anchors/resolve";
import { bumpDocument, documentAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { resizeQuote } from "@/lib/links/quote-resize";
import { rememberDismissal } from "@/lib/links/recommend";
import { isStitchLink } from "@/lib/links/stitch-link";
import { keepAcceptedLink, keepRemovedLink } from "@/lib/undo";
import { parseBody } from "@/lib/validate";

const anchorSchema = z.object({
  blockId: z.string().min(1),
  startOffset: z.number().int().min(0),
  endOffset: z.number().int().min(0),
  quotedText: z.string().min(1).max(10_000),
  prefix: z.string().max(64),
  suffix: z.string().max(64),
});

// accept: a recommended link becomes a normal link; so does a Stitch link,
// which is a recommended link whose row is already not recommended
// (lib/links/stitch-link.ts). reason: what the link is
// about — the reader types it after Close link, in the Annotations tab, or
// in the links panel. anchor / toAnchor: an end moves to a quote the reader
// selected in that end's document, or, with null, becomes the document as a
// whole (SPEC.md §13). accept with reason: the reader changed the
// description of a recommended link, then accepted it. resize: an end's
// quote takes the next word in at one side, or leaves its own word there
// out (lib/links/quote-resize.ts).
const patchSchema = z
  .object({
    accept: z.literal(true).optional(),
    reason: z.string().max(2000).optional(),
    anchor: anchorSchema.nullable().optional(),
    toAnchor: anchorSchema.nullable().optional(),
    resize: z
      .object({
        end: z.enum(["from", "to"]),
        side: z.enum(["start", "end"]),
        by: z.union([z.literal(1), z.literal(-1)]),
      })
      .optional(),
  })
  .refine(
    (d) =>
      d.accept !== undefined ||
      d.reason !== undefined ||
      d.anchor !== undefined ||
      d.toAnchor !== undefined ||
      d.resize !== undefined,
    { message: "Provide accept, reason, anchor, toAnchor, or resize" },
  );

// Accept a recommended link: it becomes a normal link — it paints in the text
// and joins the Edits panel as a LINK_ADD by its accepter. Or set the reason.
export async function PATCH(req: Request, ctx: { params: Promise<{ linkId: string }> }) {
  const t = await serverT();
  const { linkId } = await ctx.params;
  const { data, error } = await parseBody(req, patchSchema);
  if (error) return error;
  const link = await db.docLink.findUnique({
    where: { id: linkId },
    include: { toDocument: { select: { title: true } }, fromDocument: { select: { generatedCommand: true } } },
  });
  if (!link) return NextResponse.json({ error: t("api.linkNotFound") }, { status: 404 });
  const access = await documentAccess(link.fromDocumentId, "editor");
  if (access instanceof NextResponse) return access;
  if (data.anchor !== undefined || data.toAnchor !== undefined) {
    const answer = await moveEnds(link, data, t);
    // An end moved to other words, or to its document as a whole.
    if (answer.ok && !link.recommended) await linkEdited(link, access.user.id, {});
    return answer;
  }
  if (data.resize) return resizeEnd(link, data.resize, t);
  if (data.reason !== undefined && !data.accept) {
    const reason = data.reason.trim();
    const updated = await db.docLink.update({
      where: { id: linkId },
      data: { reason: reason ? reason : null },
    });
    // A link's description changed: one row of the history (LINK_EDIT), so
    // a collaborator sees who changed it. A recommended link is no history yet.
    if (!link.recommended && (link.reason ?? "") !== reason) {
      await linkEdited(link, access.user.id, { before: link.reason, after: reason || null });
    }
    await bumpDocument(link.fromDocumentId);
    return NextResponse.json(updated);
  }
  if (!link.recommended && !isStitchLink(link, link.fromDocument.generatedCommand !== null)) {
    // Accepted already (another tab, a collaborator): the description typed
    // with this Accept is still kept.
    if (data.reason === undefined) return NextResponse.json(link);
    const described = await db.docLink.update({ where: { id: linkId }, data: { reason: data.reason.trim() || null } });
    await bumpDocument(link.fromDocumentId);
    return NextResponse.json(described);
  }

  // What Accept changes is kept for Undo (lib/undo.ts).
  const [accepted, , undo] = await db.$transaction([
    db.docLink.update({
      where: { id: linkId },
      data: {
        recommended: false,
        acceptedAt: new Date(),
        // The description the reader gave the link before Accept.
        ...(data.reason !== undefined ? { reason: data.reason.trim() || null } : {}),
      },
    }),
    db.blockEdit.create({
      data: {
        documentId: link.fromDocumentId,
        blockId: link.fromBlockId,
        kind: "LINK_ADD",
        meta: {
          linkId: link.id,
          toDocumentId: link.toDocumentId,
          toTitle: link.toDocument.title,
          quotedText: link.quotedText,
        },
        userId: access.user.id,
      },
    }),
    keepAcceptedLink(link, access.user.id || null),
  ]);
  await bumpDocument(link.fromDocumentId);
  return NextResponse.json({ ...accepted, undoId: undo.id });
}

/** One LINK_EDIT row of the history: who changed a link, and its
    description before and after when that is what changed. The row is
    written beside the link; the link itself is not touched here. */
async function linkEdited(
  link: { id: string; fromDocumentId: string; fromBlockId: string; toDocumentId: string; quotedText: string; toDocument: { title: string } },
  userId: string,
  change: { before?: string | null; after?: string | null },
) {
  await db.blockEdit
    .create({
      data: {
        documentId: link.fromDocumentId,
        blockId: link.fromBlockId,
        kind: "LINK_EDIT",
        before: change.before ?? null,
        after: change.after ?? null,
        meta: { linkId: link.id, toDocumentId: link.toDocumentId, toTitle: link.toDocument.title, quotedText: link.quotedText },
        userId,
      },
    })
    .catch(() => {});
}

/** An end's quote grows or shrinks by one word at one side. The quote is
    found where it stands now (SPEC.md §5), the step is made inside its
    block, and the end's fields are written again; a step that cannot be
    made — no word left to take in, a quote of one word, an end with no
    quote — is refused and the link stays as it is. */
async function resizeEnd(
  link: {
    id: string;
    fromDocumentId: string;
    fromBlockId: string;
    startOffset: number;
    endOffset: number;
    quotedText: string;
    prefix: string;
    suffix: string;
    fromWhole: boolean;
    toDocumentId: string;
    toBlockId: string | null;
    toStartOffset: number | null;
    toEndOffset: number | null;
    toQuotedText: string | null;
    toPrefix: string | null;
    toSuffix: string | null;
  },
  resize: { end: "from" | "to"; side: "start" | "end"; by: 1 | -1 },
  t: Awaited<ReturnType<typeof serverT>>,
) {
  const refused = () => NextResponse.json({ error: t("api.linkQuoteNoStep") }, { status: 400 });
  const from = resize.end === "from";
  if (from ? link.fromWhole : link.toBlockId === null || link.toQuotedText === null) return refused();
  const documentId = from ? link.fromDocumentId : link.toDocumentId;
  const blocks = await documentBlocks(documentId);
  const now = resolveAnchor(
    blocks,
    from
      ? {
          blockId: link.fromBlockId,
          startOffset: link.startOffset,
          endOffset: link.endOffset,
          quotedText: link.quotedText,
          prefix: link.prefix,
          suffix: link.suffix,
        }
      : {
          blockId: link.toBlockId!,
          startOffset: link.toStartOffset ?? 0,
          endOffset: link.toEndOffset ?? 0,
          quotedText: link.toQuotedText!,
          prefix: link.toPrefix ?? "",
          suffix: link.toSuffix ?? "",
        },
  );
  if (!now) return NextResponse.json({ error: t("api.anchorNotResolvedInDocument") }, { status: 400 });
  const text = blocks.find((b) => b.id === now.blockId)?.text ?? "";
  const range = resizeQuote(text, now.startOffset, now.endOffset, resize.side, resize.by);
  const next = range ? resolveAnchor(blocks, { blockId: now.blockId, startOffset: range.start, endOffset: range.end }) : null;
  if (!next) return refused();
  const updated = await db.docLink.update({
    where: { id: link.id },
    data: from
      ? {
          fromBlockId: next.blockId,
          startOffset: next.startOffset,
          endOffset: next.endOffset,
          quotedText: next.quotedText,
          fromContext: null,
          prefix: next.prefix,
          suffix: next.suffix,
          fromOrphaned: false,
        }
      : {
          toBlockId: next.blockId,
          toStartOffset: next.startOffset,
          toEndOffset: next.endOffset,
          toQuotedText: next.quotedText,
          toContext: null,
          toPrefix: next.prefix,
          toSuffix: next.suffix,
          toOrphaned: false,
        },
  });
  await bumpDocument(link.fromDocumentId);
  if (link.toDocumentId !== link.fromDocumentId) await bumpDocument(link.toDocumentId);
  return NextResponse.json(updated);
}

/** An end moves to a quote, or becomes its document as a whole. A quote
    resolves through the ladder against its end's document (SPEC.md §5), or
    the write is refused. An end made whole drops the annotation or the note
    it carried: the end is the document. The link's other fields stay. */
async function moveEnds(
  link: {
    id: string;
    fromDocumentId: string;
    toDocumentId: string;
    fromNoteId: string | null;
    toNoteId: string | null;
    toBlockId: string | null;
  },
  data: z.infer<typeof patchSchema>,
  t: Awaited<ReturnType<typeof serverT>>,
) {
  const update: Prisma.DocLinkUncheckedUpdateInput = {};
  if (data.toAnchor === null) {
    if (link.fromDocumentId === link.toDocumentId) {
      return NextResponse.json({ error: t("api.linkSelfTarget") }, { status: 400 });
    }
    Object.assign(update, {
      toBlockId: null,
      toStartOffset: null,
      toEndOffset: null,
      toQuotedText: null,
      toContext: null,
      toPrefix: null,
      toSuffix: null,
      toOrphaned: false,
      toNoteId: null,
    });
  } else if (data.toAnchor) {
    const to = data.toAnchor.endOffset > data.toAnchor.startOffset
      ? resolveAnchor(await documentBlocks(link.toDocumentId), data.toAnchor)
      : null;
    if (!to) return NextResponse.json({ error: t("api.anchorNotResolvedInDocument") }, { status: 400 });
    Object.assign(update, {
      toBlockId: to.blockId,
      toStartOffset: to.startOffset,
      toEndOffset: to.endOffset,
      toQuotedText: to.quotedText,
      toContext: null,
      toPrefix: to.prefix,
      toSuffix: to.suffix,
      toOrphaned: false,
    });
  }
  if (data.anchor === null) {
    // Whole: the document's first block with words, as a link drawn in the
    // graph anchors (api/links).
    const first = (await documentBlocks(link.fromDocumentId)).find((b) => b.text.trim() !== "");
    if (!first) return NextResponse.json({ error: t("api.linkNoText") }, { status: 400 });
    if (link.fromDocumentId === link.toDocumentId && (data.toAnchor === null || (data.toAnchor === undefined && !link.toBlockId))) {
      return NextResponse.json({ error: t("api.linkSelfTarget") }, { status: 400 });
    }
    // The mention that proposed the link no longer rides it: it is not proposed again.
    await rememberDismissal(link);
    Object.assign(update, {
      fromBlockId: first.id,
      startOffset: 0,
      endOffset: first.text.length,
      quotedText: first.text,
      fromContext: null,
      prefix: "",
      suffix: "",
      fromOrphaned: false,
      fromWhole: true,
      fromNoteId: null,
    });
  } else if (data.anchor) {
    const from = data.anchor.endOffset > data.anchor.startOffset
      ? resolveAnchor(await documentBlocks(link.fromDocumentId), data.anchor)
      : null;
    if (!from) return NextResponse.json({ error: t("api.anchorNotResolvedInDocument") }, { status: 400 });
    Object.assign(update, {
      fromBlockId: from.blockId,
      startOffset: from.startOffset,
      endOffset: from.endOffset,
      quotedText: from.quotedText,
      fromContext: null,
      prefix: from.prefix,
      suffix: from.suffix,
      fromOrphaned: false,
      fromWhole: false,
    });
  }
  const updated = await db.docLink.update({ where: { id: link.id }, data: update });
  await bumpDocument(link.fromDocumentId);
  if (link.toDocumentId !== link.fromDocumentId) await bumpDocument(link.toDocumentId);
  return NextResponse.json(updated);
}

// Remove a link. Recorded as a LINK_REMOVE edit so the Edits panel shows it;
// dismissing a still-recommended link records nothing — it never was history.
// The answer carries `undoId`: Undo puts the link back (POST /api/undo/[undoId]).
export async function DELETE(_req: Request, ctx: { params: Promise<{ linkId: string }> }) {
  const t = await serverT();
  const { linkId } = await ctx.params;
  const link = await db.docLink.findUnique({
    where: { id: linkId },
    include: { toDocument: { select: { title: true } }, replies: true },
  });
  if (!link) return NextResponse.json({ error: t("api.linkNotFound") }, { status: 404 });
  const access = await documentAccess(link.fromDocumentId, "editor");
  if (access instanceof NextResponse) return access;

  // The link whole, with its replies, is kept for Undo before it goes
  // (lib/undo.ts). dismissal: this delete writes the mention's dismissal.
  const { toDocument: _to, replies, ...row } = link;
  void _to;
  const dismissal =
    link.fromNoteId !== null &&
    (await db.linkDismissal.count({ where: { noteId: link.fromNoteId, toDocumentId: link.toDocumentId } })) === 0;
  const [undo] = await db.$transaction([
    keepRemovedLink(row, replies, dismissal, access.user.id || null),
    db.docLink.delete({ where: { id: linkId } }),
    ...(link.recommended
      ? []
      : [
          db.blockEdit.create({
            data: {
              documentId: link.fromDocumentId,
              blockId: link.fromBlockId,
              kind: "LINK_REMOVE",
              meta: {
                toDocumentId: link.toDocumentId,
                toTitle: link.toDocument.title,
                quotedText: link.quotedText,
              },
              userId: access.user.id,
            },
          }),
        ]),
  ]);
  // A link an annotation's or a note's mention proposed is not proposed
  // again (lib/links/recommend.ts).
  await rememberDismissal(link);
  await bumpDocument(link.fromDocumentId);
  return NextResponse.json({ ok: true, undoId: undo.id });
}
