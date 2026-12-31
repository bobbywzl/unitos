import { featureConfigured } from "@/lib/feature-models";
import { NextResponse } from "next/server";
import { z } from "zod";
import { documentAccess } from "@/lib/collab";
import { bumpDocument } from "@/lib/collab";
import { buildContents, contentsGenerated, contentsList, editContents, partTitleFrom } from "@/lib/contents";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { jevEnabled } from "@/lib/jev";
import { buildChapters } from "@/lib/video/chapters";
import { parseBody } from "@/lib/validate";

export const maxDuration = 120;

// generate: true runs the model call that writes and stores the parts (the
// list's Generate contents button, editor role); absent or false reads
// what is stored, no model call.
const bodySchema = z.object({ generate: z.boolean().optional() });

// The contents of a document (SPEC.md §26). Stored: answered as they are,
// no model call, `fallback: false`. None stored: the document's headings,
// `fallback: true`; with `generate: true` from an editor, one model call
// builds and stores the parts and answers them — a failed call is an error
// (the list offers Try again), and a document too short to have parts
// answers no parts with `fallback: false`. A viewer reads what is stored
// and, with nothing stored, the headings; generate is not theirs.
export async function POST(req: Request, ctx: { params: Promise<{ documentId: string }> }) {
  const t = await serverT();
  const { documentId } = await ctx.params;
  const { data, error } = await parseBody(req, bodySchema);
  if (error) return error;
  const access = await documentAccess(documentId, "viewer");
  if (access instanceof NextResponse) return access;
  const document = await db.document.findUnique({
    where: { id: documentId },
    select: {
      title: true,
      contents: true,
      video: { select: { id: true } },
      blocks: {
        orderBy: { order: "asc" },
        select: { id: true, type: true, text: true, order: true, html: true },
      },
    },
  });
  if (!document) return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });
  // What the list shows: the stored parts, else the headings with the
  // reader's own parts, less what the reader removed (contentsList).
  const listed = contentsList(document.contents, document.blocks, document.title);
  if (contentsGenerated(document.contents) || !data.generate || access.role === "viewer") {
    return NextResponse.json({ ok: true, ...listed });
  }
  // A media document's contents are its chapters (SPEC.md §26): built on
  // Jev from the transcript, not by the contents prompt.
  if (document.video) {
    if (!jevEnabled()) return NextResponse.json({ error: t("api.chaptersNeedKey") }, { status: 503 });
    try {
      const parts = await buildChapters(documentId, access.user.id, req.signal);
      return NextResponse.json({ ok: true, parts, fallback: false, removed: [] });
    } catch (err) {
      console.error("Chapters failed:", err);
      return NextResponse.json({ error: t("api.contentsFailed") }, { status: 422 });
    }
  }
  if (!(await featureConfigured("contents"))) {
    return NextResponse.json({ error: t("api.contentsNeedsKey") }, { status: 503 });
  }
  try {
    const parts = await buildContents(documentId, access.user.id, req.signal);
    return NextResponse.json({ ok: true, parts, fallback: false, removed: listed.removed });
  } catch (err) {
    console.error("Contents failed:", err);
    return NextResponse.json({ error: t("api.contentsFailed") }, { status: 422 });
  }
}

// The reader's edit of the list (SPEC.md §26, editor): remove takes the
// part at a block out of the list (the X on its row); set puts the
// reader's own part at a block — a new part, a new title for a part, or a
// removed part put back by Undo. With no title the part is named by the
// block's first words. Nothing of the document's text changes, and a
// removed row is kept as a row, so Undo and a re-parse still find it.
const editSchema = z.union([
  z.object({ remove: z.string().min(1) }),
  z.object({
    set: z.object({
      blockId: z.string().min(1),
      title: z.string().trim().max(200).optional(),
      level: z.union([z.literal(1), z.literal(2)]).optional(),
    }),
  }),
]);

export async function PATCH(req: Request, ctx: { params: Promise<{ documentId: string }> }) {
  const t = await serverT();
  const { documentId } = await ctx.params;
  const { data, error } = await parseBody(req, editSchema);
  if (error) return error;
  const access = await documentAccess(documentId, "editor");
  if (access instanceof NextResponse) return access;
  const document = await db.document.findUnique({
    where: { id: documentId },
    select: {
      title: true,
      contents: true,
      blocks: {
        orderBy: { order: "asc" },
        select: { id: true, type: true, text: true, order: true, html: true },
      },
    },
  });
  if (!document) return NextResponse.json({ error: t("api.documentNotFound") }, { status: 404 });
  const blockId = "remove" in data ? data.remove : data.set.blockId;
  const block = document.blocks.find((b) => b.id === blockId);
  // A part starts at a block of this document.
  if (!block) return NextResponse.json({ error: t("api.blockNotFound") }, { status: 404 });
  const rows =
    "remove" in data
      ? editContents(document.contents, { remove: blockId })
      : editContents(document.contents, {
          set: {
            blockId,
            title: data.set.title || partTitleFrom(block.text) || t("api.contentsUntitled"),
            level: data.set.level ?? 1,
          },
        });
  await db.document.update({ where: { id: documentId }, data: { contents: rows } });
  await bumpDocument(documentId);
  return NextResponse.json({ ok: true, ...contentsList(rows, document.blocks, document.title) });
}
