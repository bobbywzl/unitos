import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { documentBlocks, resolveAnchor } from "@/lib/anchors/resolve";
import { bumpDocument, documentAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { rememberDismissal } from "@/lib/links/recommend";
import { isStitchLink } from "@/lib/links/stitch-link";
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
// whole (SPEC.md §13).
const patchSchema = z
  .object({
    accept: z.literal(true).optional(),
    reason: z.string().max(2000).optional(),
    anchor: anchorSchema.nullable().optional(),
    toAnchor: anchorSchema.nullable().optional(),
  })
  .refine(
    (d) => d.accept !== undefined || d.reason !== undefined || d.anchor !== undefined || d.toAnchor !== undefined,
    { message: "Provide accept, reason, anchor, or toAnchor" },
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
    return moveEnds(link, data, t);
  }
  if (data.reason !== undefined) {
    const reason = data.reason.trim();
    const updated = await db.docLink.update({
      where: { id: linkId },
      data: { reason: reason ? reason : null },
    });
    await bumpDocument(link.fromDocumentId);
    return NextResponse.json(updated);
  }
  if (!link.recommended && !isStitchLink(link, link.fromDocument.generatedCommand !== null)) {
    return NextResponse.json(link);
  }

  const [accepted] = await db.$transaction([
    db.docLink.update({ where: { id: linkId }, data: { recommended: false, acceptedAt: new Date() } }),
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
  ]);
  await bumpDocument(link.fromDocumentId);
  return NextResponse.json(accepted);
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
export async function DELETE(_req: Request, ctx: { params: Promise<{ linkId: string }> }) {
  const t = await serverT();
  const { linkId } = await ctx.params;
  const link = await db.docLink.findUnique({
    where: { id: linkId },
    include: { toDocument: { select: { title: true } } },
  });
  if (!link) return NextResponse.json({ error: t("api.linkNotFound") }, { status: 404 });
  const access = await documentAccess(link.fromDocumentId, "editor");
  if (access instanceof NextResponse) return access;

  await db.$transaction([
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
  return NextResponse.json({ ok: true });
}
