import { NextResponse } from "next/server";
import { bumpDocument, documentAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { linkAcceptPayload, linkRemovePayload, linksMadePayload } from "@/lib/undo";

// Undo (SPEC.md §13): `POST /api/undo/[undoId]` takes back the action on
// links the entry was kept for (lib/undo.ts). The account that ran the
// action undoes it, with the editor role the action needed, once: a second
// Undo answers 409.
//   LINK_REMOVE: the link comes back whole, with its id and its replies. A
//     link the reader had made joins History again as a LINK_ADD.
//   LINK_ACCEPT: the link is a recommended link again, with the description
//     it had. History keeps the Accept and gains a LINK_REMOVE: the link is
//     no longer one.
//   LINKS_MADE: the recommended links the command made are removed, each
//     only while it is still as the command left it: a link the reader
//     accepted since, or replied to, stays.
export async function POST(_req: Request, ctx: { params: Promise<{ undoId: string }> }) {
  const t = await serverT();
  const { undoId } = await ctx.params;
  const entry = await db.undoEntry.findUnique({ where: { id: undoId } });
  const gone = () => NextResponse.json({ error: t("api.undoNotPossible") }, { status: 404 });
  if (!entry) return gone();

  if (entry.kind === "LINK_REMOVE") {
    const kept = linkRemovePayload.safeParse(entry.payload);
    if (!kept.success) return gone();
    const { link, replies, dismissal } = kept.data;
    const access = await documentAccess(link.fromDocumentId, "editor");
    if (access instanceof NextResponse) return access;
    if ((entry.userId ?? "") !== (access.user.id ?? "")) return gone();
    if (entry.undoneAt) return NextResponse.json({ error: t("api.undoDone") }, { status: 409 });
    // Both documents must still be there, and the link must not be.
    const [documents, existing, toDocument] = await Promise.all([
      db.document.count({ where: { id: { in: [link.fromDocumentId, link.toDocumentId] } } }),
      db.docLink.findUnique({ where: { id: link.id }, select: { id: true } }),
      db.document.findUnique({ where: { id: link.toDocumentId }, select: { title: true } }),
    ]);
    if (existing) return NextResponse.json({ error: t("api.undoDone") }, { status: 409 });
    if (documents < new Set([link.fromDocumentId, link.toDocumentId]).size) return gone();
    await db.$transaction([
      db.docLink.create({
        data: {
          ...link,
          acceptedAt: link.acceptedAt ? new Date(link.acceptedAt) : null,
          similarAt: link.similarAt ? new Date(link.similarAt) : null,
          createdAt: new Date(link.createdAt),
        },
      }),
      ...(replies.length > 0
        ? [
            db.reply.createMany({
              data: replies.map((r) => ({ ...r, docLinkId: link.id, createdAt: new Date(r.createdAt) })),
              skipDuplicates: true,
            }),
          ]
        : []),
      ...(link.recommended
        ? []
        : [
            db.blockEdit.create({
              data: {
                documentId: link.fromDocumentId,
                blockId: link.fromBlockId,
                kind: "LINK_ADD",
                meta: {
                  linkId: link.id,
                  toDocumentId: link.toDocumentId,
                  toTitle: toDocument?.title ?? "",
                  quotedText: link.quotedText,
                },
                userId: access.user.id,
              },
            }),
          ]),
      ...(dismissal && link.fromNoteId
        ? [db.linkDismissal.deleteMany({ where: { noteId: link.fromNoteId, toDocumentId: link.toDocumentId } })]
        : []),
      db.undoEntry.update({ where: { id: undoId }, data: { undoneAt: new Date() } }),
    ]);
    await bumpDocument(link.fromDocumentId);
    if (link.toDocumentId !== link.fromDocumentId) await bumpDocument(link.toDocumentId);
    return NextResponse.json({ ok: true, linkId: link.id });
  }

  if (entry.kind === "LINK_ACCEPT") {
    const kept = linkAcceptPayload.safeParse(entry.payload);
    if (!kept.success) return gone();
    const link = await db.docLink.findUnique({
      where: { id: kept.data.linkId },
      include: { toDocument: { select: { title: true } } },
    });
    if (!link) return gone();
    const access = await documentAccess(link.fromDocumentId, "editor");
    if (access instanceof NextResponse) return access;
    if ((entry.userId ?? "") !== (access.user.id ?? "")) return gone();
    if (entry.undoneAt) return NextResponse.json({ error: t("api.undoDone") }, { status: 409 });
    await db.$transaction([
      db.docLink.update({
        where: { id: link.id },
        data: {
          recommended: kept.data.recommended,
          acceptedAt: kept.data.acceptedAt ? new Date(kept.data.acceptedAt) : null,
          reason: kept.data.reason,
        },
      }),
      db.blockEdit.create({
        data: {
          documentId: link.fromDocumentId,
          blockId: link.fromBlockId,
          kind: "LINK_REMOVE",
          meta: { toDocumentId: link.toDocumentId, toTitle: link.toDocument.title, quotedText: link.quotedText },
          userId: access.user.id,
        },
      }),
      db.undoEntry.update({ where: { id: undoId }, data: { undoneAt: new Date() } }),
    ]);
    await bumpDocument(link.fromDocumentId);
    return NextResponse.json({ ok: true, linkId: link.id });
  }

  if (entry.kind === "LINKS_MADE") {
    const kept = linksMadePayload.safeParse(entry.payload);
    if (!kept.success) return gone();
    const links = await db.docLink.findMany({
      where: { id: { in: kept.data.linkIds } },
      select: { id: true, fromDocumentId: true, recommended: true, acceptedAt: true, _count: { select: { replies: true } } },
    });
    if (entry.undoneAt) return NextResponse.json({ error: t("api.undoDone") }, { status: 409 });
    let removed = 0;
    let user: string | null = null;
    const touched = new Set<string>();
    for (const link of links) {
      const access = await documentAccess(link.fromDocumentId, "editor");
      if (access instanceof NextResponse) return access;
      user = access.user.id ?? "";
      if ((entry.userId ?? "") !== user) return gone();
      // Still as the command left it: recommended, not accepted, no reply.
      if (!link.recommended || link.acceptedAt || link._count.replies > 0) continue;
      await db.docLink.delete({ where: { id: link.id } });
      touched.add(link.fromDocumentId);
      removed++;
    }
    await db.undoEntry.update({ where: { id: undoId }, data: { undoneAt: new Date() } });
    for (const documentId of touched) await bumpDocument(documentId);
    return NextResponse.json({ ok: true, removed, kept: kept.data.linkIds.length - removed });
  }

  return gone();
}
