import { NextResponse } from "next/server";
import { originalAnchor } from "@/lib/original/anchor";
import { z } from "zod";
import { documentBlocks, passageSources, resolvePassage, segmentsSchema } from "@/lib/anchors/passage";
import { bumpNotebook, notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { annotationsSection } from "@/lib/derive/context";
import { pageBlockText } from "@/lib/handwritten/pages";
import { serverT } from "@/lib/i18n/server";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { regionSchema, timeRangeSchema } from "@/lib/video/types";
import { imageAnchor } from "@/lib/original/image-anchor";
import { videoAnchorFor } from "@/lib/video/anchor";
import { recommendMentionLinks } from "@/lib/links/recommend";
import { parseBody } from "@/lib/validate";

const anchorSchema = z.object({
  blockId: z.string().min(1),
  startOffset: z.number().int().min(0),
  endOffset: z.number().int().min(0),
  quotedText: z.string().min(1).max(10_000),
  prefix: z.string().max(64),
  suffix: z.string().max(64),
});

// A video annotation (SPEC.md §11): a time range, an optional drawn region,
// and the comment. The server picks the anchor block and the quoted text.
const videoSchema = z.object({
  startTime: z.number().min(0),
  endTime: z.number().min(0),
  region: regionSchema.optional(),
  comment: z.string().min(1).max(10_000),
  // The title, when the reader gave one: the comment's first line, as a
  // note's title is (a level-one heading), and the collapsed row's phrase.
  title: z.string().max(120).optional(),
});

// A page annotation (SPEC.md §16): a drawn region on a PAGE block, and the
// comment, the highlight color (the lasso highlight), or both — a color with
// a comment is a highlight the note rides on, like a text highlight. The
// server picks the quoted text.
// On a page of a PDF import's Original view (§30) the page's number stands
// in for the PAGE block: `page`, never both.
const pageSchema = z
  .object({
    blockId: z.string().min(1).optional(),
    page: z.number().int().min(1).max(100_000).optional(),
    region: regionSchema,
    comment: z.string().min(1).max(10_000).optional(),
    color: z.enum(["clay", "sage", "gold", "plum"]).optional(),
  })
  .refine((d) => d.comment !== undefined || d.color !== undefined, {
    message: "Provide a comment, a color, or both",
  })
  .refine((d) => (d.blockId === undefined) !== (d.page === undefined), {
    message: "Provide blockId or page",
  });

const createSchema = z
  .object({
    notebookId: z.string().min(1),
    documentId: z.string().min(1),
    anchor: anchorSchema.optional(),
    // A selection over several blocks (lib/anchors/passage.ts): one anchor
    // per block, the first being `anchor`; every segment becomes a source.
    segments: segmentsSchema,
    color: z.enum(["clay", "sage", "gold", "plum"]).optional(),
    comment: z.string().max(10_000).optional(),
    video: videoSchema.optional(),
    page: pageSchema.optional(),
  })
  .refine((d) => [d.anchor, d.video, d.page].filter(Boolean).length === 1, {
    message: "Provide exactly one of anchor, video, and page",
  });

// Highlights and comments are notes in the hidden Annotations section.
// A highlight has a color and content = quotedText; a comment has color null and
// content = the comment text. A video annotation is a comment whose source is a
// time range instead of a text span; a page annotation is a comment whose
// source is a drawn region on a PAGE block.
export async function POST(req: Request) {
  const t = await serverT();
  const { data, error } = await parseBody(req, createSchema);
  if (error) return error;

  if (data.comment !== undefined && !data.comment.trim()) {
    return NextResponse.json({ error: t("api.commentEmpty") }, { status: 400 });
  }

  const notebook = await db.notebook.findUnique({ where: { id: data.notebookId } });
  if (!notebook) return NextResponse.json({ error: t("api.corpusNotFound") }, { status: 404 });
  const access = await notebookAccess(data.notebookId, "editor");
  if (access instanceof NextResponse) return access;

  const attachment = await db.notebookDocument.findUnique({
    where: {
      notebookId_documentId: { notebookId: data.notebookId, documentId: data.documentId },
    },
  });
  if (!attachment) {
    return NextResponse.json({ error: t("api.documentNotAttachedToCorpus") }, { status: 404 });
  }

  if (data.page) return createPageAnnotation(data.notebookId, data.documentId, data.page, access.user.id, t);
  if (data.video) return createVideoAnnotation(data.notebookId, data.documentId, data.video, access.user.id, t);
  if (!data.anchor) return NextResponse.json({ error: t("api.anchorMissing") }, { status: 400 });
  if (data.anchor.endOffset <= data.anchor.startOffset) {
    return NextResponse.json({ error: t("api.anchorOffsetsInvalid") }, { status: 400 });
  }

  // The anchor resolves through the ladder (SPEC.md §5): block id and offsets,
  // then the quote inside the block, then the quote across the document — a
  // re-parse gives every block a new id while an open reader still sends the
  // old ones. Provenance is non-negotiable (SPEC.md §1): the stored quote is
  // the text at the stored offsets, or the anchor is rejected.
  const passage = resolvePassage(await documentBlocks(data.documentId), data.anchor, data.segments);
  const anchor = passage[0];
  if (!anchor) {
    return NextResponse.json({ error: t("api.anchorNotResolvedInDocument") }, { status: 400 });
  }

  const section = await annotationsSection(data.notebookId);
  const order = await db.note.count({ where: { sectionId: section.id } });

  // A highlight has a color; its content is the note when one was typed, else
  // the quote (the whole passage, one paragraph per block). A comment without
  // a color stays a plain comment.
  const comment = data.comment?.trim();
  const content = comment ? comment : passage.map((s) => s.quotedText).join("\n\n").slice(0, 5000);
  const color = data.color ?? (comment ? null : "clay");

  // The same highlight twice is one highlight, not two stacked cards.
  const duplicate = await db.note.findFirst({
    where: {
      sectionId: section.id,
      content,
      color,
      sources: {
        some: {
          blockId: anchor.blockId,
          startOffset: anchor.startOffset,
          endOffset: anchor.endOffset,
          orphaned: false,
          layer: null,
        },
      },
    },
    include: { sources: true },
  });
  if (duplicate) return NextResponse.json(duplicate, { status: 200 });

  const note = await db.note.create({
    data: {
      sectionId: section.id,
      content,
      status: "ACCEPTED",
      color,
      createdById: access.user.id,
      order,
      // One source per segment: the marks cover the whole passage.
      sources: { create: passageSources(data.documentId, passage) },
    },
    include: { sources: true },
  });
  // A comment that names another document of the project proposes a link
  // from its passage to that document (SPEC.md §13, lib/links/recommend.ts).
  const recommendedLinks = comment ? await recommendMentionLinks(note.id) : [];
  await bumpNotebook(data.notebookId);
  return NextResponse.json(recommendedLinks.length > 0 ? { ...note, recommendedLinks } : note, { status: 201 });
}

// A page annotation: a note whose source carries the drawn region on a PAGE
// block (SPEC.md §16). With a color it is a lasso highlight — the loop paints
// in that color, and a typed comment rides on it; without one it is a plain
// comment. The server picks the quoted text.
async function createPageAnnotation(
  notebookId: string,
  documentId: string,
  page: z.infer<typeof pageSchema>,
  createdById: string,
  t: TFunc,
) {
  let anchor: { blockId: string; quotedText: string; page: number | null } | null = null;
  if (page.page !== undefined) {
    anchor = await originalAnchor(documentId, page.page, page.region);
  } else {
    const block = await db.block.findUnique({
      where: { id: page.blockId },
      select: { id: true, documentId: true, type: true, page: true },
    });
    if (block && block.documentId === documentId && block.type === "PAGE" && block.page !== null) {
      anchor = { blockId: block.id, quotedText: pageBlockText(block.page), page: null };
    } else {
      // A region on an image of the document (lib/original/image-anchor.ts).
      const image = await imageAnchor(documentId, page.blockId);
      if (image) anchor = { blockId: image.blockId, quotedText: image.quotedText, page: null };
    }
  }
  if (!anchor) {
    return NextResponse.json({ error: t("api.blockNotInDocument") }, { status: 404 });
  }

  const section = await annotationsSection(notebookId);
  const order = await db.note.count({ where: { sectionId: section.id } });
  const note = await db.note.create({
    data: {
      sectionId: section.id,
      content: page.comment?.trim() || anchor.quotedText,
      color: page.color ?? null,
      status: "ACCEPTED",
      createdById,
      order,
      sources: {
        create: {
          documentId,
          blockId: anchor.blockId,
          startOffset: 0,
          endOffset: 0,
          quotedText: anchor.quotedText,
          prefix: "",
          suffix: "",
          region: page.region,
          page: anchor.page,
        },
      },
    },
    include: { sources: true },
  });
  await bumpNotebook(notebookId);
  return NextResponse.json(note, { status: 201 });
}

// A video annotation: a comment note whose source carries the time range and
// the drawn region. The server picks the anchor block and the quoted text.
async function createVideoAnnotation(
  notebookId: string,
  documentId: string,
  video: z.infer<typeof videoSchema>,
  createdById: string,
  t: TFunc,
) {
  if (!timeRangeSchema.safeParse(video).success) {
    return NextResponse.json({ error: t("api.endBeforeStart") }, { status: 400 });
  }
  const asset = await db.videoAsset.findUnique({
    where: { documentId },
    select: { duration: true },
  });
  if (!asset) {
    return NextResponse.json({ error: t("api.noVideo") }, { status: 404 });
  }
  const { startTime } = video;
  const title = video.title?.replace(/\s+/g, " ").trim() ?? "";
  let endTime = video.endTime;
  if (asset.duration !== null) {
    if (startTime >= asset.duration) {
      return NextResponse.json({ error: t("api.startPastVideoEnd") }, { status: 400 });
    }
    endTime = Math.min(endTime, asset.duration);
  }
  const anchor = await videoAnchorFor(documentId, startTime, endTime);
  if (!anchor) {
    return NextResponse.json({ error: t("api.noVideoBlock") }, { status: 404 });
  }

  const section = await annotationsSection(notebookId);
  const order = await db.note.count({ where: { sectionId: section.id } });
  const note = await db.note.create({
    data: {
      sectionId: section.id,
      content: title ? `# ${title}\n\n${video.comment.trim()}` : video.comment.trim(),
      gist: title || null,
      status: "ACCEPTED",
      createdById,
      order,
      sources: {
        create: {
          documentId,
          blockId: anchor.blockId,
          startOffset: 0,
          endOffset: 0,
          quotedText: anchor.quotedText,
          prefix: "",
          suffix: "",
          startTime,
          endTime,
          region: video.region,
        },
      },
    },
    include: { sources: true },
  });
  await bumpNotebook(notebookId);
  return NextResponse.json(note, { status: 201 });
}
