import { createHash } from "node:crypto";
import { after, NextResponse } from "next/server";
import type { User } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { duplicateAnswer } from "@/lib/documents/duplicates";
import { bumpNotebook, notebookAccess } from "@/lib/collab";
import { runConversion } from "@/lib/handwritten/convert";
import { renderPageImages } from "@/lib/handwritten/page-images";
import { renderUploadedSlidePictures } from "@/lib/handwritten/slide-pictures";
import { IMAGE_EXTENSIONS, sniffImage } from "@/lib/handwritten/image";
import { ImageTooLargeError, imageToPdf } from "@/lib/handwritten/image-pdf";
import { serverT } from "@/lib/i18n/server";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { progressResponse } from "@/lib/ingest-response";
import { describeIngestError, ingestFailure } from "@/lib/parse/ingest-error";
import { addedResult, attachDocument } from "@/lib/parse/attach";
import { keepVideoBytes, sniffMedia } from "@/lib/video/storage";
import { runTranscription } from "@/lib/video/transcription-job";
import { MAX_VIDEO_BYTES, UPLOAD_CHUNK_BYTES } from "@/lib/video/types";
import { parseBody } from "@/lib/validate";
import { isMarkdownFile } from "@/lib/markdown-file";
import { isDelimitedText, isSheetsFile } from "@/lib/office-file";
import { pageRangesSchema } from "@/lib/pdf-pages";
import { refreshSkeleton } from "@/lib/graph/skeleton";

// Media uploads kick off transcription in after(); a long audio's chunked run
// plus the cleanup pass needs the headroom.
export const maxDuration = 300;

const MAX_PDF_BYTES = 50 * 1024 * 1024;

const bodySchema = z.object({
  // The folder of the project the new document lands in (SPEC.md §6).
  folderId: z.string().min(1).nullable().optional(),
  uploadId: z.string().regex(/^[a-zA-Z0-9-]{8,64}$/),
  filename: z.string().min(1),
  notebookId: z.string().min(1),
  // page: a page sent from the browser (SPEC.md §15), staged by
  // /share/target; url is its address when known.
  kind: z.enum(["pdf", "video", "page"]).default("pdf"),
  url: z.url().optional(),
  // pages and convert are the PDF directives (SPEC.md §16), set by the
  // upload assistant's import pick; video ignores them.
  pages: z.boolean().default(false),
  convert: z.boolean().default(true),
  // The PDF's pages the reader chose (SPEC.md §15); absent, every page. PDF only.
  pdfPages: pageRangesSchema.optional(),
  // The part of a recording to import (SPEC.md §15), seconds: the range the
  // reader picked in the upload box. Absent = the whole recording. Video only.
  clipStart: z.number().min(0).optional(),
  clipEnd: z.number().min(0).optional(),
  // The reader said Add again to the ask a repeat add answers with (409
  // `duplicate`, lib/documents/duplicates.ts). The 409 keeps the staged
  // chunks, so the confirmed retry completes the same uploadId.
  confirmDuplicate: z.boolean().default(false),
  // A split (SPEC.md §15): the box completes one staged PDF once per
  // slice, at the same time, so each request leaves the chunks staged and
  // the box clears them when the last one ends (DELETE /api/uploads). PDF only.
  keepStaged: z.boolean().default(false),
  // A slice's name from the PDF's outline: the document's title. PDF only.
  title: z.string().trim().min(1).max(300).optional(),
}).refine((d) => d.clipStart === undefined || d.clipEnd === undefined || d.clipEnd > d.clipStart, {
  message: "clipEnd must be after clipStart",
});

type Body = z.infer<typeof bodySchema>;

// Assembles the chunks of a large upload and ingests the result. PDFs run the
// same parse, save, attach path as a direct upload to /api/documents. Videos
// and audio become a media document (SPEC.md §11): Document + VIDEO block +
// VideoAsset (an audio/* sniff marks it audio), with the staged chunks copied
// to VideoChunk rows inside Postgres — the file never assembles in server
// memory.
export async function POST(req: Request) {
  const user = await currentUser();
  const t = await serverT();
  const { data, error } = await parseBody(req, bodySchema);
  if (error) return error;
  const notebook = await db.notebook.findUnique({ where: { id: data.notebookId } });
  if (!notebook) return NextResponse.json({ error: t("api.corpusNotFound") }, { status: 404 });
  const access = await notebookAccess(data.notebookId, "editor");
  if (access instanceof NextResponse) return access;

  if (data.kind === "video") return completeVideo(data, access.user, t);

  // The parse chain (jsdom, unpdf) loads per request; see /api/documents.
  let parse: typeof import("@/lib/parse/ingest");
  try {
    parse = await import("@/lib/parse/ingest");
  } catch (err) {
    console.error("Parse module load failed:", err);
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: t("api.parsingUnavailable", { message }) },
      { status: 500 },
    );
  }

  const chunks = await db.uploadChunk.findMany({
    where: { uploadId: data.uploadId },
    orderBy: { index: "asc" },
  });
  if (chunks.length === 0) {
    return NextResponse.json({ error: t("api.uploadNotFound") }, { status: 404 });
  }
  if (chunks.some((c, i) => c.index !== i)) {
    return NextResponse.json({ error: t("api.uploadMissingChunks") }, { status: 400 });
  }
  const total = chunks.reduce((n, c) => n + c.data.length, 0);
  if (total > MAX_PDF_BYTES) {
    await db.uploadChunk.deleteMany({ where: { uploadId: data.uploadId } });
    return NextResponse.json({ error: t("api.pdfTooLarge") }, { status: 413 });
  }

  let bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk.data, offset);
    offset += chunk.data.length;
  }

  if (data.kind === "page") return completeSentPage(parse, data, bytes, access.user, t);

  let filename = data.filename;
  let pages = data.pages;
  // An image imports as one handwritten page (SPEC.md §16): it wraps into a
  // one-page PDF here and skips the judgment — there is no text layer to weigh.
  const wrapped = sniffImage(bytes) !== null;
  if (wrapped) {
    try {
      bytes = await imageToPdf(bytes);
    } catch (err) {
      console.error("Image wrap failed:", err);
      await db.uploadChunk.deleteMany({ where: { uploadId: data.uploadId } });
      const error =
        err instanceof ImageTooLargeError
          ? t("api.imagePixelsTooMany", { width: err.width, height: err.height })
          : t("api.imageUnreadable");
      return NextResponse.json({ error }, { status: 400 });
    }
    filename = filename.replace(IMAGE_EXTENSIONS, "");
    pages = true;
  }
  // A file the account already has asks first (SPEC.md §15): nothing
  // parses, and the chunks stay staged for the confirmed retry (swept after
  // a day when none comes, /api/uploads).
  const repeat = await duplicateAnswer(
    access.user,
    data.notebookId,
    { fileHash: createHash("sha256").update(bytes).digest("hex"), pdfPages: data.pdfPages },
    data.confirmDuplicate,
    t,
  );
  if (repeat) return repeat;
  // Chunks are staging only; the assembled bytes are in memory now. A
  // split's slices each read them (keepStaged).
  if (!data.keepStaged) await db.uploadChunk.deleteMany({ where: { uploadId: data.uploadId } });

  if (wrapped) {
    // A PDF of one page now, read as handwritten pages below.
  } else if (parse.sniffOfficeFile(bytes) === "docx") {
    // A Word file (SPEC.md §30): its own parser, no judgment, no model pass.
    return progressResponse(async (onProgress) => {
      try {
        const { document, deduped } = await parse.ingestDocx(bytes, filename, onProgress, {}, user?.id ?? null);
        await attachDocument(data.notebookId, document.id, data.folderId);
        await bumpNotebook(data.notebookId);
        if (!deduped) after(() => refreshSkeleton(document.id, user?.id ?? null).catch(() => {}));
        return await addedResult(data.notebookId, document, deduped);
      } catch (err) {
        console.error("Word ingest failed:", err);
        throw new Error(describeIngestError(err, t, "file"));
      }
    });
  } else if (parse.sniffOfficeFile(bytes) !== null || (!parse.isZipBytes(bytes) && isSheetsFile({ type: "", name: filename }) && isDelimitedText(bytes, filename))) {
    // Slides and sheets (SPEC.md §27): a .pptx, a .xlsx, or a .csv/.tsv
    // parses with its own parser, no judgment, no model pass.
    const format = parse.sniffOfficeFile(bytes) === "pptx" ? "slides" : "sheets";
    return progressResponse(async (onProgress) => {
      try {
        const { document, deduped } =
          format === "slides"
            ? await parse.ingestSlides(bytes, filename, onProgress, {}, user?.id ?? null)
            : await parse.ingestSheets(bytes, filename, onProgress, {}, user?.id ?? null);
        await attachDocument(data.notebookId, document.id, data.folderId);
        await bumpNotebook(data.notebookId);
        if (!deduped) after(() => refreshSkeleton(document.id, user?.id ?? null).catch(() => {}));
        // An uploaded deck's pictures render after the response (SPEC.md §27).
        if (!deduped && format === "slides") {
          const deck = bytes;
          after(() => renderUploadedSlidePictures(document.id, deck).catch((err) => console.warn("[slides] pictures failed:", err)));
        }
        return await addedResult(data.notebookId, document, deduped);
      } catch (err) {
        console.error("Slides/sheets ingest failed:", err);
        throw new Error(describeIngestError(err, t, "file"));
      }
    });
  } else if (isMarkdownFile({ type: "", name: filename })) {
    // A Markdown file (SPEC.md §2): the URL walk reads it, no judgment.
    return progressResponse(async (onProgress) => {
      try {
        const { document, deduped } = await parse.ingestMarkdown(bytes, filename, onProgress, {}, user?.id ?? null);
        await attachDocument(data.notebookId, document.id, data.folderId);
        await bumpNotebook(data.notebookId);
        return await addedResult(data.notebookId, document, deduped);
      } catch (err) {
        console.error("Markdown ingest failed:", err);
        throw new Error(describeIngestError(err, t, "file"));
      }
    });
  } else if (!parse.isPdfBytes(bytes)) {
    return NextResponse.json({ error: t("api.notPdf") }, { status: 400 });
  }

  return progressResponse(async (onProgress) => {
    try {
      const { document, deduped } = await parse.ingestPdf(
        bytes,
        filename,
        onProgress,
        {
          pages,
          convert: data.convert,
          pdfPages: data.pdfPages,
          title: data.title,
          // A scan reads its pages inside the add (SPEC.md §16).
          deadline: parse.modelPassDeadline(maxDuration),
        },
        user?.id ?? null,
      );
      await attachDocument(data.notebookId, document.id, data.folderId);
      await bumpNotebook(data.notebookId);
      if (!deduped && document.handwritten) {
        // The pages render and store after the response (SPEC.md §16); the
        // reader loads them as they land, and the page image route renders
        // any page still missing on request.
        after(() => renderPageImages(document.id).catch(() => {}));
      }
      if (!deduped && document.handwritten && document.conversionStatus === "NONE") {
        // A handwritten document (SPEC.md §16): conversion starts on its own —
        // the text is the point. conversionStatus OFF = the reader said not
        // to convert; nothing starts.
        after(() => runConversion(document.id, user?.id ?? null).catch(() => {}));
      }
      return await addedResult(data.notebookId, document, deduped);
    } catch (err) {
      console.error("PDF ingest failed:", err);
      throw new Error(describeIngestError(err, t, "pdf"));
    }
  });
}

// Video completion. The staged chunks are validated in place (uniform slice
// size, contiguous), hashed one at a time (a file the account already has
// asks first), then copied to VideoChunk rows with one INSERT … SELECT.
async function completeVideo(data: Body, user: User, t: TFunc) {
  const staged = await db.$queryRaw<{ index: number; len: number }[]>`
    SELECT "index", octet_length("data") AS len
    FROM "UploadChunk" WHERE "uploadId" = ${data.uploadId} ORDER BY "index"`;
  if (staged.length === 0) {
    return NextResponse.json({ error: t("api.uploadNotFound") }, { status: 404 });
  }
  const contiguous = staged.every(
    (c, i) => c.index === i && (i === staged.length - 1 || c.len === UPLOAD_CHUNK_BYTES),
  );
  if (!contiguous) {
    await db.uploadChunk.deleteMany({ where: { uploadId: data.uploadId } });
    return NextResponse.json({ error: t("api.uploadMissingChunks") }, { status: 400 });
  }
  const size = staged.reduce((n, c) => n + c.len, 0);
  if (size > MAX_VIDEO_BYTES) {
    await db.uploadChunk.deleteMany({ where: { uploadId: data.uploadId } });
    return NextResponse.json({ error: t("api.videoTooLarge") }, { status: 413 });
  }

  // Hash chunk by chunk — 3.5 MB resident at a time, never the whole file.
  const hash = createHash("sha256");
  let mimeType: string | null = null;
  for (const { index } of staged) {
    const chunk = await db.uploadChunk.findUnique({
      where: { uploadId_index: { uploadId: data.uploadId, index } },
      select: { data: true },
    });
    if (!chunk) {
      return NextResponse.json({ error: t("api.uploadMissingChunks") }, { status: 400 });
    }
    if (index === 0) {
      mimeType = sniffMedia(chunk.data);
      if (!mimeType) {
        await db.uploadChunk.deleteMany({ where: { uploadId: data.uploadId } });
        return NextResponse.json({ error: t("api.notMedia") }, { status: 400 });
      }
    }
    hash.update(chunk.data);
  }
  const fileHash = hash.digest("hex");

  // A file the account already has asks first (SPEC.md §15): the chunks
  // stay staged for the confirmed retry (swept after a day when none comes).
  const repeat = await duplicateAnswer(user, data.notebookId, { fileHash }, data.confirmDuplicate, t);
  if (repeat) return repeat;

  const title = data.filename.replace(/\.[a-z0-9]+$/i, "");
  return progressResponse(async (onProgress) => {
    onProgress("save");
    const document = await db.$transaction(async (tx) => {
      const doc = await tx.document.create({
        data: { title, fileHash },
      });
      // Exactly one VIDEO block: the pane renders the player from it, and
      // video anchors point at it when no transcript block fits (SPEC.md §11).
      await tx.block.create({
        data: { documentId: doc.id, order: 0, type: "VIDEO", text: title },
      });
      await tx.videoAsset.create({
        data: {
          documentId: doc.id,
          mimeType: mimeType!,
          size,
          chunkSize: UPLOAD_CHUNK_BYTES,
          clipStart: data.clipStart ?? null,
          clipEnd: data.clipEnd ?? null,
        },
      });
      return doc;
    });
    try {
      const asset = await db.videoAsset.findUniqueOrThrow({
        where: { documentId: document.id },
        select: { id: true },
      });
      // To the file store, else to VideoChunk rows (lib/video/storage.ts).
      await keepVideoBytes({ id: asset.id, mimeType: mimeType! }, data.uploadId, staged.length, UPLOAD_CHUNK_BYTES).catch(
        (err) => {
          console.error("Video bytes not kept:", err);
          throw new Error(t("api.videoCopyIncomplete"));
        },
      );
      await db.uploadChunk.deleteMany({ where: { uploadId: data.uploadId } });
      await attachDocument(data.notebookId, document.id, data.folderId);
      await bumpNotebook(data.notebookId);
      // Transcription starts on its own — the transcript is the point. The
      // recommended-links scan follows it, so it reads the transcript.
      after(() =>
        runTranscription(document.id).catch(() => {}),
      );
    } catch (err) {
      // A half-saved video document must not survive; chunks cascade with it.
      await db.document.delete({ where: { id: document.id } }).catch(() => {});
      await db.uploadChunk.deleteMany({ where: { uploadId: data.uploadId } });
      console.error("Video ingest failed:", err);
      throw new Error(err instanceof Error ? err.message : t("api.videoSaveFailed"));
    }
    return { id: document.id, title, deduped: false };
  });
}

// A page sent from the browser (SPEC.md §15): the staged HTML parses as a
// fetched page does, with its address as the document's source when known.
// A page with an address the account already has asks first, as a link does.
async function completeSentPage(
  parse: typeof import("@/lib/parse/ingest"),
  data: Body,
  bytes: Uint8Array,
  user: User,
  t: Awaited<ReturnType<typeof serverT>>,
) {
  const userId = user.id;
  const url = data.url ?? null;
  if (url) {
    const repeat = await duplicateAnswer(
      user,
      data.notebookId,
      { url, splitMarker: parse.SPLIT_URL_MARKER },
      data.confirmDuplicate,
      t,
    );
    if (repeat) return repeat;
  }
  await db.uploadChunk.deleteMany({ where: { uploadId: data.uploadId } });
  const html = new TextDecoder().decode(bytes);
  return progressResponse(async (onProgress) => {
    try {
      const { document, deduped } = await parse.ingestSentPage(
        { html, url },
        onProgress,
        { deadline: parse.modelPassDeadline(maxDuration) },
        userId,
      );
      await attachDocument(data.notebookId, document.id, data.folderId);
      await bumpNotebook(data.notebookId);
      if (!deduped) after(() => refreshSkeleton(document.id, userId).catch(() => {}));
      return await addedResult(data.notebookId, document, deduped);
    } catch (err) {
      console.error("Sent page ingest failed:", err);
      throw ingestFailure(err, t, "url");
    }
  });
}
