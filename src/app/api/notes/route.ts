import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { originalAnchor } from "@/lib/original/anchor";
import { regionSchema } from "@/lib/video/types";
import { imageAnchor } from "@/lib/original/image-anchor";
import { z } from "zod";
import { bumpNotebook, sectionAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { sourceInputSchema } from "@/lib/anchors/input";
import { documentBlocks, MAX_SEGMENTS, passageSources, resolvePassage } from "@/lib/anchors/passage";
import type { ResolvedAnchor } from "@/lib/anchors/resolve";
import { serverT } from "@/lib/i18n/server";
import { sectionAfterRemoval } from "@/lib/notes/gone";
import { normalizeNoteOrders } from "@/lib/order";
import { videoAnchorFor } from "@/lib/video/anchor";
import { timeRangeSchema } from "@/lib/video/types";
import { recommendMentionLinks } from "@/lib/links/recommend";
import { parseBody } from "@/lib/validate";

const createSchema = z
  .object({
    sectionId: z.string().min(1),
    // The note's id, chosen by the client before the create leaves
    // (lib/notes/client-id.ts): a create sent again — a reload while the
    // first one was on its way, the offline queue replaying — answers with
    // the note the first one made instead of a second copy.
    id: z
      .string()
      .regex(/^c[a-z0-9]{20,40}$/)
      .optional(),
    content: z.string().min(1).max(50_000).optional(),
    // A note made of an annotation (SPEC.md §6): the annotation's text and
    // anchors are copied into the new note, and the annotation stays where
    // it is, still painted in the article. content is then not sent.
    fromAnnotationId: z.string().min(1).optional(),
    source: sourceInputSchema.optional(),
    // A selection over several blocks of the source's document
    // (lib/anchors/passage.ts): one anchor per block, the first being
    // `source`; every segment becomes a source of the note.
    segments: z.array(sourceInputSchema.omit({ documentId: true })).min(1).max(MAX_SEGMENTS).optional(),
    // A video source (SPEC.md §11): a time range; the server picks the anchor
    // block and the quoted text. Used by Find's "Add to notes".
    video: z
      .object({
        documentId: z.string().min(1),
        startTime: z.number().min(0),
        endTime: z.number().min(0),
      })
      .optional(),
    // A region drawn on a page of a PDF import's Original view (SPEC.md
    // §30): the server picks the anchor row and the quoted text.
    page: z
      .object({
        documentId: z.string().min(1),
        page: z.number().int().min(1).max(100_000).optional(),
        // An image of the document stands in for the page
        // (lib/original/image-anchor.ts): `blockId`, never both.
        blockId: z.string().min(1).optional(),
        region: regionSchema,
      })
      .refine((d) => (d.blockId === undefined) !== (d.page === undefined), { message: "Provide blockId or page" })
      .optional(),
    // Assistant-written notes carry their authorship, and land pending when the
    // user has not approved them one by one (Auto mode). Find, distill, ask,
    // and voice results always land pending. Nothing enters notes silently
    // (SPEC.md §1).
    origin: z.enum(["assistant", "find", "distill", "ask", "voice"]).optional(),
    pending: z.boolean().optional(),
    // A note written in a section's composer lands at the top of the section
    // (SPEC.md §6); everything else lands at the end.
    top: z.boolean().optional(),
    // The document the note is written in (SPEC.md §6): the open document,
    // sent by the tray's composer. A note with a source, a video range, or
    // an annotation takes that document; the notes full page sends none.
    documentId: z.string().min(1).optional(),
    // "keep": a source whose anchor no longer resolves leaves the note
    // without it, and the answer carries sourceDropped: the words land (the
    // offline queue replaying Add to notes, a quote dropped on a section).
    // Unset, the create is refused whole.
    onSourceLost: z.enum(["refuse", "keep"]).optional(),
    // When the note was written: the offline queue sends the time the note
    // was queued, so a note written offline keeps its own date when it syncs
    // (WRITTEN_AT_MAX_AGE_MS back at most; never later than now).
    writtenAt: z.string().datetime().optional(),
  })
  .refine((d) => !(d.source && d.video), { message: "Provide source or video, not both" })
  .refine((d) => Boolean(d.content) !== Boolean(d.fromAnnotationId), {
    message: "Provide content or fromAnnotationId, not both",
  });

/** The oldest writtenAt a create takes: older reads as now. */
const WRITTEN_AT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** The time a new note is dated: writtenAt when it is in range, else now. */
function writtenTime(writtenAt: string | undefined): Date {
  const now = Date.now();
  const at = writtenAt ? Date.parse(writtenAt) : NaN;
  return Number.isFinite(at) && at <= now && at >= now - WRITTEN_AT_MAX_AGE_MS ? new Date(at) : new Date(now);
}

// Manual notes, with an optional anchor (manual extract). Derived notes are created by /api/derive.
export async function POST(req: Request) {
  const t = await serverT();
  const { data, error } = await parseBody(req, createSchema);
  if (error) return error;

  // A section deleted elsewhere while its composer was writing (lib/notes/gone.ts):
  // the note goes to the section that takes the deleted one's notes' words.
  const section =
    (await db.section.findUnique({ where: { id: data.sectionId } })) ?? (await sectionAfterRemoval(data.sectionId));
  if (!section) return NextResponse.json({ error: t("api.sectionNotFound") }, { status: 404 });
  const sectionId = section.id;
  const access = await sectionAccess(sectionId, "editor");
  if (access instanceof NextResponse) return access;

  // The same create again: the note it made, as it is now.
  if (data.id) {
    const made = await madeBefore(data.id, section.notebookId, access.user.id);
    if (made === "taken") return NextResponse.json({ error: t("api.noteIdTaken") }, { status: 409 });
    if (made) return NextResponse.json(made, { status: 200 });
  }

  // The source resolves through the ladder (SPEC.md §5): block id and offsets,
  // then the quote inside the block, then the quote across the document — a
  // re-parse gives every block a new id while an open reader still sends the
  // old ones.
  let sources: (ResolvedAnchor & { documentId: string })[] = [];
  let sourceDropped = false;
  if (data.source) {
    if (data.source.endOffset <= data.source.startOffset) {
      return NextResponse.json({ error: t("api.anchorOffsetsInvalid") }, { status: 400 });
    }
    const passage = resolvePassage(await documentBlocks(data.source.documentId), data.source, data.segments);
    if (passage.length > 0) sources = passageSources(data.source.documentId, passage);
    else if (data.onSourceLost === "keep") sourceDropped = true;
    else {
      return NextResponse.json({ error: t("api.anchorNotResolvedInDocument"), code: "sourceLost" }, { status: 400 });
    }
  }

  let videoSource: {
    documentId: string;
    blockId: string;
    quotedText: string;
    startTime: number;
    endTime: number;
  } | null = null;
  if (data.video) {
    if (!timeRangeSchema.safeParse(data.video).success) {
      return NextResponse.json({ error: t("api.endBeforeStart") }, { status: 400 });
    }
    const anchor = await videoAnchorFor(data.video.documentId, data.video.startTime, data.video.endTime);
    if (!anchor) {
      return NextResponse.json({ error: t("api.noVideoBlock") }, { status: 404 });
    }
    videoSource = {
      documentId: data.video.documentId,
      blockId: anchor.blockId,
      quotedText: anchor.quotedText,
      startTime: data.video.startTime,
      endTime: data.video.endTime,
    };
  }

  let pageSource: { documentId: string; blockId: string; quotedText: string; page: number | null; region: Prisma.InputJsonValue } | null = null;
  if (data.page) {
    const image = data.page.page === undefined ? await imageAnchor(data.page.documentId, data.page.blockId) : null;
    const anchor = image
      ? { blockId: image.blockId, quotedText: image.quotedText, page: null }
      : data.page.page !== undefined
        ? await originalAnchor(data.page.documentId, data.page.page, data.page.region)
        : null;
    if (!anchor) return NextResponse.json({ error: t("api.blockNotInDocument") }, { status: 404 });
    pageSource = { documentId: data.page.documentId, blockId: anchor.blockId, quotedText: anchor.quotedText, page: anchor.page, region: data.page.region };
  }

  const ORIGIN_TYPE = {
    assistant: "SYNTHESIS",
    find: "FIND",
    distill: "DISTILL",
    ask: "ASK",
    voice: "VOICE",
  } as const;
  const derivationType = data.origin ? ORIGIN_TYPE[data.origin] : undefined;
  const alwaysPending = data.origin !== undefined && data.origin !== "assistant";

  // From an annotation: its text, and copies of its anchors, so the note and
  // the annotation stay anchored to the same words (SPEC.md §5).
  let content = data.content ?? "";
  let copiedSources: {
    documentId: string;
    blockId: string;
    startOffset: number;
    endOffset: number;
    quotedText: string;
    prefix: string;
    suffix: string;
    orphaned: boolean;
    layer: string | null;
    startTime: number | null;
    endTime: number | null;
    region?: Prisma.InputJsonValue;
    page: number | null;
  }[] = [];
  if (data.fromAnnotationId) {
    const annotation = await db.note.findUnique({
      where: { id: data.fromAnnotationId },
      include: { sources: true, section: { select: { hidden: true, notebookId: true } } },
    });
    if (!annotation || !annotation.section.hidden || annotation.section.notebookId !== section.notebookId) {
      return NextResponse.json({ error: t("api.noteNotFound") }, { status: 404 });
    }
    content = annotation.content;
    // A source whose document was deleted has no passage left to copy.
    copiedSources = annotation.sources.flatMap((source) =>
      source.documentId === null
        ? []
        : [
            {
              documentId: source.documentId,
              blockId: source.blockId,
              startOffset: source.startOffset,
              endOffset: source.endOffset,
              quotedText: source.quotedText,
              prefix: source.prefix,
              suffix: source.suffix,
              orphaned: source.orphaned,
              layer: source.layer,
              startTime: source.startTime,
              endTime: source.endTime,
              ...(source.region === null ? {} : { region: source.region as Prisma.InputJsonValue }),
              page: source.page,
            },
          ],
    );
  }
  if (!content.trim()) return NextResponse.json({ error: t("api.validationFailed") }, { status: 400 });

  // The document the note belongs to (SPEC.md §6): the passage's, the video's,
  // the annotation's first anchor's, else the one the composer named — when
  // it is attached to this project; a document that is not is nobody's.
  let documentId: string | null =
    sources[0]?.documentId ??
    videoSource?.documentId ??
    pageSource?.documentId ??
    copiedSources[0]?.documentId ??
    (sourceDropped ? data.source?.documentId : undefined) ??
    data.documentId ??
    null;
  if (documentId) {
    const attached = await db.notebookDocument.findUnique({
      where: { notebookId_documentId: { notebookId: section.notebookId, documentId } },
      select: { documentId: true },
    });
    if (!attached) documentId = null;
  }

  const count = await db.note.count({ where: { sectionId } });
  const written = writtenTime(data.writtenAt);
  const note = await db.note.create({
    data: {
      ...(data.id ? { id: data.id } : {}),
      sectionId,
      content,
      // Find, distill, ask, and voice output is AI output: it lands PENDING, no exceptions (SPEC.md §1).
      status: data.pending || alwaysPending ? "PENDING" : "ACCEPTED",
      ...(derivationType ? { derivationType } : {}),
      createdById: access.user.id,
      documentId,
      createdAt: written,
      updatedAt: written,
      // Top: before every sibling; the normalize below makes the orders 0..n again.
      order: data.top ? -1 : count,
      ...(sources.length > 0 ? { sources: { create: sources } } : {}),
      ...(copiedSources.length > 0 ? { sources: { create: copiedSources } } : {}),
      ...(pageSource
        ? {
            sources: {
              create: {
                documentId: pageSource.documentId,
                blockId: pageSource.blockId,
                startOffset: 0,
                endOffset: 0,
                quotedText: pageSource.quotedText,
                prefix: "",
                suffix: "",
                region: pageSource.region,
                page: pageSource.page,
              },
            },
          }
        : {}),
      ...(videoSource
        ? {
            sources: {
              create: {
                documentId: videoSource.documentId,
                blockId: videoSource.blockId,
                startOffset: 0,
                endOffset: 0,
                quotedText: videoSource.quotedText,
                prefix: "",
                suffix: "",
                startTime: videoSource.startTime,
                endTime: videoSource.endTime,
              },
            },
          }
        : {}),
    },
    include: { sources: true },
  }).catch(async (err: unknown) => {
    // Two copies of one create at once: the other one made the note.
    if (data.id && err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const made = await madeBefore(data.id, section.notebookId, access.user.id);
      if (made && made !== "taken") return made;
    }
    throw err;
  });
  if (data.top) await normalizeNoteOrders(sectionId);
  // Words a person wrote that name another document of the project propose
  // a link (SPEC.md §13, lib/links/recommend.ts).
  const recommendedLinks = data.origin === undefined ? await recommendMentionLinks(note.id) : [];
  await bumpNotebook(section.notebookId);
  return NextResponse.json(
    {
      ...note,
      ...(sourceDropped ? { sourceDropped: true } : {}),
      ...(recommendedLinks.length > 0 ? { recommendedLinks } : {}),
    },
    { status: 201 },
  );
}

/** The note an earlier copy of this create made: null when there is none,
    "taken" when the id is another person's note or in another project. */
async function madeBefore(id: string, notebookId: string, userId: string) {
  const note = await db.note.findUnique({ where: { id }, include: { sources: true } });
  if (!note) return null;
  const section = await db.section.findUnique({ where: { id: note.sectionId }, select: { notebookId: true } });
  if (section?.notebookId !== notebookId || note.createdById !== userId) return "taken" as const;
  return note;
}
