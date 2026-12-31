import { join } from "node:path";
import { db } from "@/lib/db";
import { PDF_CMAPS } from "@/lib/pdf-runtime";
import type { Region } from "@/lib/video/types";
import { cropBox } from "@/lib/figure-crop";
import type { SKRSContext2D } from "@napi-rs/canvas";
import type { PageWord } from "@/lib/original/words";

// Handwritten documents (SPEC.md §16): page rendering from the stored PDF
// bytes. One place renders pages for the page image route, the classifier,
// conversion, and Highlight & ask — same width rules everywhere.
// unpdf loads per call, not with the module: routes import this file at the
// top level, and loading the parse chain with a route module broke responses
// on Vercel before (see /api/documents). The same holds for pdfjs-dist.

// A scan stores its pages as JBIG2, CCITT fax, or JPEG 2000 images, and
// pdf.js decodes those three with WebAssembly modules only. unpdf's pdf.js
// cannot load them: every such image fails to decode and the page renders
// white — a scanned book's pages, its classification samples, and its
// conversion input were all blank. Renders open the PDF with pdfjs-dist, the
// same pdf.js version unpdf bundles (6.1.200, so the CMaps in
// src/lib/parse/pdf/cmaps/ still match), with its wasm folder. The parse and
// the page counts stay on unpdf. A PDF that names a standard font (Helvetica,
// Times) without embedding it draws from pdfjs-dist's standard fonts, as it
// did from unpdf's. next.config.ts traces both folders and the worker into
// the API functions. pdf.js wants the trailing slashes.
const PDFJS_DIST = join(process.cwd(), "node_modules", "pdfjs-dist");
const PDF_DECODERS = {
  wasmUrl: `${join(PDFJS_DIST, "wasm")}/`,
  standardFontDataUrl: `${join(PDFJS_DIST, "standard_fonts")}/`,
};

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
type RenderDocument = Awaited<ReturnType<PdfJs["getDocument"]>["promise"]>;
type WorkerGlobal = { pdfjsWorker?: { WorkerMessageHandler?: unknown } };

// pdf.js on Node runs its worker in the same thread, and takes it from
// globalThis.pdfjsWorker when that is set — the first time a document opens,
// once for good. unpdf's bundle sets that global to its own worker, which
// cannot load the decoders, so a render opened after any parse ran on it and
// drew a scan white again. Renders take pdfjs-dist's own worker instead,
// handed to pdfjs-dist's fake worker setup before its first document. The
// worker module sets the global as it loads; the global goes back to what it
// was, so the parse keeps unpdf's worker. Loaded once per process.
let renderer: Promise<PdfJs> | null = null;
function loadRenderer(): Promise<PdfJs> {
  renderer ??= (async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const scope = globalThis as WorkerGlobal;
    const prior = Object.getOwnPropertyDescriptor(scope, "pdfjsWorker");
    const { WorkerMessageHandler } = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    // Only pdfjs-dist's own assignment is undone: a global unpdf set while
    // the module loaded stays.
    if (scope.pdfjsWorker?.WorkerMessageHandler === WorkerMessageHandler) {
      if (prior) Object.defineProperty(scope, "pdfjsWorker", prior);
      else delete scope.pdfjsWorker;
    }
    Object.defineProperty(pdfjs.PDFWorker, "_setupFakeWorkerGlobal", {
      value: Promise.resolve(WorkerMessageHandler),
      configurable: true,
    });
    return pdfjs;
  })();
  return renderer;
}

// pdf.js 6.1.200 paints an opaque RGB image (ImageKind RGB_24BPP: every
// photo, every color or gray scan) by turning it into RGBA 16 rows at a time
// (putBinaryImageData, convertRGBToRGBA), and that conversion's tail loop
// starts from the image's first byte instead of the chunk's (j = i * 4, not
// srcPos + i * 4): each chunk walks every byte before it, writing nothing.
// The time grows with the square of the image's height — a 12 MP photo's
// page took 11 s, a 9000 x 9000 scan's two renders 5 minutes. pdf.js fixed
// the loop later. Here such an image turns into RGBA once, as its data
// reaches the page (PDFObjects.resolve, for the page's objects and the
// document's shared ones), and pdf.js paints it by copy: the same pixels,
// the same render. Images benchmark finding: page images of photos and
// scans were the slowest step of every add of one.
const RGB_24BPP = 2;
const RGBA_32BPP = 3;
type ImageData24 = { kind?: unknown; data?: unknown; width?: unknown; height?: unknown };
let rgbPaintFixed = false;

function rgbaImage(value: unknown): unknown {
  const image = value as ImageData24 | null;
  if (!image || typeof image !== "object" || image.kind !== RGB_24BPP) return value;
  const { data, width, height } = image;
  if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray)) return value;
  if (typeof width !== "number" || typeof height !== "number") return value;
  const pixels = width * height;
  if (data.length < pixels * 3) return value;
  const rgba = new Uint8ClampedArray(pixels * 4);
  for (let p = 0, q = 0; q < rgba.length; p += 3, q += 4) {
    rgba[q] = data[p];
    rgba[q + 1] = data[p + 1];
    rgba[q + 2] = data[p + 2];
    rgba[q + 3] = 255;
  }
  return { ...image, kind: RGBA_32BPP, data: rgba };
}

// pdf.js paints an image through a canvas of the image's own size: a
// 25000 x 18000 one-bit scan (56 MB as decoded) asks for a 1.8 GB canvas,
// and a 35000 x 35000 one asks for 4.9 GB, which Skia refuses. An image past
// PAINT_MAX_PIXELS is box-averaged by a whole factor to at most
// PAINT_TARGET_PIXELS before it reaches the page: no page image draws more
// than 24 MP (pageImageWidth), so the page looks the same. An image at or
// under PAINT_MAX_PIXELS is untouched, so every render it was in before
// stays the same. Images benchmark finding: a large-format JBIG2 scan took
// the add past 2 GB, and a giant CCITT scan's pages drew nothing.
const GRAYSCALE_1BPP = 1;
const PAINT_MAX_PIXELS = 100_000_000;
const PAINT_TARGET_PIXELS = 16_000_000;

type DecodedImage = { kind: number; data: Uint8Array | Uint8ClampedArray; width: number; height: number };

function decodedImage(value: unknown): DecodedImage | null {
  const image = value as ImageData24 | null;
  if (!image || typeof image !== "object") return null;
  const { kind, data, width, height } = image;
  if (kind !== GRAYSCALE_1BPP && kind !== RGB_24BPP && kind !== RGBA_32BPP) return null;
  if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray)) return null;
  if (typeof width !== "number" || typeof height !== "number" || width < 1 || height < 1) return null;
  const length = kind === GRAYSCALE_1BPP ? ((width + 7) >> 3) * height : width * height * (kind === RGB_24BPP ? 3 : 4);
  return data.length >= length ? { kind, data, width, height } : null;
}

/** An image past PAINT_MAX_PIXELS, box-averaged to at most
    PAINT_TARGET_PIXELS, as RGBA; any other value as it is. */
function reducedImage(value: unknown): unknown {
  const image = decodedImage(value);
  if (!image || image.width * image.height <= PAINT_MAX_PIXELS) return value;
  const { kind, data, width, height } = image;
  const k = Math.ceil(Math.sqrt((width * height) / PAINT_TARGET_PIXELS));
  const w = Math.ceil(width / k);
  const h = Math.ceil(height / k);
  const channels = kind === GRAYSCALE_1BPP ? 1 : kind === RGB_24BPP ? 3 : 4;
  const stride = kind === GRAYSCALE_1BPP ? (width + 7) >> 3 : width * channels;
  const sum = new Float64Array(w * 4);
  const count = new Uint32Array(w);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let ty = 0; ty < h; ty++) {
    sum.fill(0);
    count.fill(0);
    const y1 = Math.min(height, (ty + 1) * k);
    for (let y = ty * k; y < y1; y++) {
      const row = y * stride;
      if (kind === GRAYSCALE_1BPP) {
        // A set bit is white, a clear bit black (pdf.js
        // convertBlackAndWhiteToRGBA); rows are padded to whole bytes.
        for (let x = 0; x < width; x++) {
          const tx = (x / k) | 0;
          count[tx]++;
          if ((data[row + (x >> 3)] >> (7 - (x & 7))) & 1) sum[tx * 4] += 255;
        }
      } else {
        for (let x = 0, p = row; x < width; x++, p += channels) {
          const tx = (x / k) | 0;
          count[tx]++;
          sum[tx * 4] += data[p];
          sum[tx * 4 + 1] += data[p + 1];
          sum[tx * 4 + 2] += data[p + 2];
          sum[tx * 4 + 3] += channels === 4 ? data[p + 3] : 255;
        }
      }
    }
    for (let tx = 0; tx < w; tx++) {
      const n = count[tx] || 1;
      const q = (ty * w + tx) * 4;
      if (kind === GRAYSCALE_1BPP) {
        out[q] = out[q + 1] = out[q + 2] = sum[tx * 4] / n;
        out[q + 3] = 255;
      } else {
        out[q] = sum[tx * 4] / n;
        out[q + 1] = sum[tx * 4 + 1] / n;
        out[q + 2] = sum[tx * 4 + 2] / n;
        out[q + 3] = sum[tx * 4 + 3] / n;
      }
    }
  }
  return { ...(value as object), kind: RGBA_32BPP, data: out, width: w, height: h };
}

/** Once per process: images reach the page as RGBA (see above). objs is a
    page's PDFObjects; its class is not exported, so the fix goes on its
    prototype. */
function fixRgbPaint(objs: unknown): void {
  if (rgbPaintFixed || !objs) return;
  const proto = Object.getPrototypeOf(objs) as { resolve?: (id: string, data?: unknown) => void };
  const resolve = proto.resolve;
  if (typeof resolve !== "function") return;
  proto.resolve = function (this: unknown, id: string, data: unknown = null) {
    const reduced = reducedImage(data);
    return resolve.call(this, id, reduced === data ? rgbaImage(data) : reduced);
  };
  rgbPaintFixed = true;
}

/** The PDF opened for rendering, from a copy of the bytes (pdf.js detaches
    its buffer). The caller destroys it. */
async function openForRender(bytes: Uint8Array): Promise<RenderDocument> {
  const { getDocument } = await loadRenderer();
  return getDocument({ data: new Uint8Array(bytes), ...PDF_CMAPS, ...PDF_DECODERS }).promise;
}

// ── The stored PDF, read by range ────────────────────────────────────────────
// A page render needs the PDF's cross-reference table and that page's own
// objects: a few hundred KB of a file of tens of MB. A render that first
// took the whole file out of the database (Document.fileData) spent nearly
// all its time on that: 36 MB, 300 pages — 2.5 s for the file, 0.15 s for
// the page, on every page the reader scrolled to. Here pdf.js asks for the
// byte ranges it needs and each one is a substring of the column, so a
// page costs the same in a small PDF and in a large one. A PDF's bytes are
// compressed already, so Postgres stores the column uncompressed and a
// substring reads its own slice alone.
//
// The opened PDF stays for STORED_PDF_IDLE_MS after its last use, so the
// next pages of the same document skip the open and the ranges read
// before. A document's file never changes once stored (a re-parse keeps it,
// a new upload is a new document), so the kept PDF cannot go stale. Jobs on
// one PDF run one at a time, in the order they came.
const RANGE_CHUNK_BYTES = 262_144;
const STORED_PDF_IDLE_MS = 20_000;
const STORED_PDFS_MAX = 2;

type StoredPdf = {
  pdf: Promise<RenderDocument | null>;
  /** Rejects when a range fails to read: pdf.js has no way to be told, and
      waits for the bytes for good. Every job on the PDF races it. */
  failed: Promise<never>;
  queue: Promise<unknown>;
  uses: number;
  idle: ReturnType<typeof setTimeout> | null;
};
const storedPdfs = new Map<string, StoredPdf>();

/** The document's stored PDF opened by range. pdf is null when the
    document has no stored file. */
function openStoredPdf(documentId: string): Pick<StoredPdf, "pdf" | "failed"> {
  let fail: (err: unknown) => void = () => {};
  const failed = new Promise<never>((_, reject) => {
    fail = reject;
  });
  // Read by the jobs that race it; a PDF no job is on fails unheard.
  failed.catch(() => {});
  const open = async (): Promise<RenderDocument | null> => {
    const { getDocument, PDFDataRangeTransport } = await loadRenderer();
    const rows = await db.$queryRaw<{ length: number | null }[]>`
      SELECT octet_length("fileData")::int AS length FROM "Document" WHERE "id" = ${documentId}`;
    const length = rows[0]?.length ?? 0;
    if (length < 1) return null;
    class StoredRange extends PDFDataRangeTransport {
      requestDataRange(begin: number, end: number): void {
        db.$queryRaw<{ data: Uint8Array | null }[]>`
          SELECT substring("fileData" from ${begin + 1}::int for ${end - begin}::int) AS data
          FROM "Document" WHERE "id" = ${documentId}`
          .then((read) => {
            const data = read[0]?.data;
            if (!data || data.length === 0) throw new Error(`no bytes at ${begin}`);
            // pdf.js keeps the chunk: it gets its own copy, off the driver's buffer.
            this.onDataRange(begin, new Uint8Array(data));
          })
          .catch(fail);
      }
    }
    const task = getDocument({
      range: new StoredRange(length, null),
      rangeChunkSize: RANGE_CHUNK_BYTES,
      // Only what a page asks for is read: no fetch of the rest of the file.
      disableAutoFetch: true,
      disableStream: true,
      ...PDF_CMAPS,
      ...PDF_DECODERS,
    });
    failed.catch(() => void task.destroy().catch(() => {}));
    return Promise.race([task.promise, failed]);
  };
  return { pdf: open(), failed };
}

function closeStoredPdf(documentId: string, entry: StoredPdf): void {
  if (storedPdfs.get(documentId) === entry) storedPdfs.delete(documentId);
  if (entry.idle) clearTimeout(entry.idle);
  entry.pdf.then((pdf) => pdf?.loadingTask.destroy()).catch(() => {});
}

/** job run on the document's stored PDF, opened by range. Null when the
    document has no stored file. Throws when the PDF does not open or the
    job fails; the kept PDF is dropped then, and the next call opens it anew. */
async function withStoredPdf<T>(documentId: string, job: (pdf: RenderDocument) => Promise<T>): Promise<T | null> {
  let entry = storedPdfs.get(documentId);
  if (!entry) {
    // Room for the new one: the PDFs no job is using go first, oldest first.
    for (const [id, other] of storedPdfs) {
      if (storedPdfs.size < STORED_PDFS_MAX) break;
      if (other.uses === 0) closeStoredPdf(id, other);
    }
    entry = { ...openStoredPdf(documentId), queue: Promise.resolve(), uses: 0, idle: null };
    // A failed open is read by the job that awaits it, below.
    entry.pdf.catch(() => {});
    storedPdfs.set(documentId, entry);
  }
  const kept = entry;
  kept.uses++;
  if (kept.idle) clearTimeout(kept.idle);
  kept.idle = null;
  const run = kept.queue.then(async () => {
    const pdf = await kept.pdf;
    return pdf ? Promise.race([job(pdf), kept.failed]) : null;
  });
  kept.queue = run.catch(() => {});
  try {
    const result = await run;
    if (result === null && (await kept.pdf) === null) closeStoredPdf(documentId, kept);
    return result;
  } catch (err) {
    closeStoredPdf(documentId, kept);
    throw err;
  } finally {
    kept.uses--;
    if (kept.uses === 0 && storedPdfs.get(documentId) === kept) {
      kept.idle = setTimeout(() => closeStoredPdf(documentId, kept), STORED_PDF_IDLE_MS);
      kept.idle.unref?.();
    }
  }
}

/** The document's whole stored file: what a render falls back on when the
    read by range fails. */
async function storedPdfBytes(documentId: string): Promise<Uint8Array | null> {
  const document = await db.document.findUnique({ where: { id: documentId }, select: { fileData: true } });
  return document?.fileData ? new Uint8Array(document.fileData) : null;
}

/** job run on the document's stored PDF: read by range, and from the whole
    file when that fails. Null when the document has no stored file. */
async function onStoredPdf<T>(documentId: string, job: (pdf: RenderDocument) => Promise<T>): Promise<T | null> {
  try {
    return await withStoredPdf(documentId, job);
  } catch (err) {
    console.warn("[handwritten] render by range failed, reading the whole file:", err);
  }
  const bytes = await storedPdfBytes(documentId);
  if (!bytes) return null;
  const pdf = await openForRender(bytes);
  try {
    return await job(pdf);
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** One page of the document's stored PDF rendered to JPEG at width. page is
    1-based. Null when the document has no stored file or holds no such page. */
export async function renderStoredPageJpeg(
  documentId: string,
  page: number,
  width: RenderWidth,
): Promise<{ image: Uint8Array<ArrayBuffer>; size: PageSize } | null> {
  return onStoredPdf(documentId, async (pdf) => {
    if (page < 1 || page > pdf.numPages) return null;
    const drawn = await drawPage(pdf, page, width);
    return { image: ownBytes(drawn.canvas.toBuffer("image/jpeg", PAGE_IMAGE_QUALITY)), size: drawn.size };
  });
}

/** One page of the document's stored PDF rendered to PNG at width. page is
    1-based. Null when the document has no stored file or holds no such page. */
export async function renderStoredPagePng(
  documentId: string,
  page: number,
  width: RenderWidth = PAGE_IMAGE_WIDTH,
): Promise<Uint8Array<ArrayBuffer> | null> {
  return onStoredPdf(documentId, async (pdf) => {
    if (page < 1 || page > pdf.numPages) return null;
    const drawn = await drawPage(pdf, page, width);
    return ownBytes(drawn.canvas.toBuffer("image/png"));
  });
}

/** One page drawn on a node canvas at width. page is 1-based. */
async function drawPage(pdf: RenderDocument, n: number, renderWidth: RenderWidth) {
  const { createCanvas } = await import("@napi-rs/canvas");
  const page = await pdf.getPage(n);
  fixRgbPaint(page.objs);
  try {
    const base = page.getViewport({ scale: 1 });
    const width = widthFor(renderWidth, base.width, base.height, n);
    const size = pageSizeAt(base.width, base.height, width);
    const viewport = page.getViewport({ scale: width / Math.max(1, base.width) });
    const canvas = createCanvas(size.width, size.height);
    // pdf.js types name the DOM canvas; the node canvas draws the same.
    await page.render({
      canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D,
      viewport,
    }).promise;
    return { canvas, size };
  } finally {
    page.cleanup();
  }
}

/** Encoded image bytes in a fresh ArrayBuffer-backed array: Response and
    the model SDK both want Uint8Array<ArrayBuffer>. */
function ownBytes(encoded: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(encoded.byteLength);
  out.set(encoded);
  return out;
}

// The reader's page image and the conversion input. Wide enough that small
// handwriting stays legible.
export const PAGE_IMAGE_WIDTH = 1400;
// The classifier only decides handwritten vs text article; smaller is enough.
export const CLASSIFY_IMAGE_WIDTH = 900;
// The stored page image (PageImage): JPEG, since a scanned or drawn page
// is a photo-like picture — a fraction of the PNG's bytes at this quality.
export const PAGE_IMAGE_QUALITY = 85;

export type PageSize = { width: number; height: number };

// A new document's page image (pageImageWidth): a page more than twice as
// wide as tall keeps PAGE_IMAGE_SHORT_SIDE px of height; no page draws more
// than PAGE_IMAGE_MAX_PIXELS, the picture an image add keeps
// (lib/handwritten/image-pdf.ts), nor more than JPEG_MAX_SIDE px a side (JPEG
// stops at 65535).
const PAGE_IMAGE_SHORT_SIDE = 700;
const PAGE_IMAGE_MAX_PIXELS = 24_000_000;
const JPEG_MAX_SIDE = 65_000;

/** The width a new document's page image draws at, from the page's size in
    points: PAGE_IMAGE_WIDTH, wider for a wide page, narrower for a page so
    tall it would pass the pixel cap. A stored page image keeps the width it
    was drawn at (PageImage.width, lib/handwritten/page-images.ts): an old
    document draws at PAGE_IMAGE_WIDTH as it always did. Images benchmark
    finding: a 9000 x 1000 panorama drew 1400 x 156, its words a few pixels
    high, and a 1170 x 16000 screenshot drew 1400 x 19144, 27 megapixels. */
export function pageImageWidth(pageWidth: number, pageHeight: number): number {
  const aspect = Math.max(1, pageWidth) / Math.max(1, pageHeight);
  const wanted = aspect > PAGE_IMAGE_WIDTH / PAGE_IMAGE_SHORT_SIDE ? PAGE_IMAGE_SHORT_SIDE * aspect : PAGE_IMAGE_WIDTH;
  const capped = Math.min(wanted, Math.sqrt(PAGE_IMAGE_MAX_PIXELS * aspect), JPEG_MAX_SIDE, JPEG_MAX_SIDE * aspect);
  return Math.max(1, Math.floor(capped));
}

/** A render's width: one width for every page, or one per page from its
    size in points and its number (1-based). */
export type RenderWidth = number | ((pageWidth: number, pageHeight: number, page: number) => number);

function widthFor(width: RenderWidth, pageWidth: number, pageHeight: number, page: number): number {
  return typeof width === "number" ? width : width(pageWidth, pageHeight, page);
}

/** The PDF's page count, from a copy of the bytes (pdf.js detaches its buffer). */
export async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes), PDF_CMAPS);
  return pdf.numPages;
}

/** One page rendered to PNG. page is 1-based. */
export async function renderPdfPage(
  bytes: Uint8Array,
  page: number,
  width: RenderWidth = PAGE_IMAGE_WIDTH,
): Promise<Uint8Array<ArrayBuffer>> {
  const pdf = await openForRender(bytes);
  try {
    const { canvas } = await drawPage(pdf, page, width);
    return ownBytes(canvas.toBuffer("image/png"));
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** Every page's size in pixels when rendered at width, in page order
    (index 0 = page 1). Reads the page boxes only — no render. */
export async function pdfPageSizes(
  bytes: Uint8Array,
  width: RenderWidth = PAGE_IMAGE_WIDTH,
): Promise<PageSize[]> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes), PDF_CMAPS);
  try {
    const sizes: PageSize[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      sizes.push(pageSizeAt(viewport.width, viewport.height, widthFor(width, viewport.width, viewport.height, n)));
      page.cleanup();
    }
    return sizes;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

function pageSizeAt(pageWidth: number, pageHeight: number, width: number): PageSize {
  const scale = width / Math.max(1, pageWidth);
  return { width: Math.round(pageWidth * scale), height: Math.round(pageHeight * scale) };
}

/** Pages rendered to JPEG at width, the PDF opened once for all of them.
    Each page goes to onPage as it finishes; onPage returning false stops the
    run (the caller's time budget). A page whose render fails is skipped
    with a warning — the caller still has the others. */
export async function renderPdfPagesJpeg(
  bytes: Uint8Array,
  pages: number[],
  width: RenderWidth,
  onPage: (page: number, image: Uint8Array<ArrayBuffer>, size: PageSize) => Promise<boolean | void>,
): Promise<void> {
  const pdf = await openForRender(bytes);
  try {
    for (const n of pages) {
      if (n < 1 || n > pdf.numPages) continue;
      let image: Uint8Array<ArrayBuffer>;
      let size: PageSize;
      try {
        const drawn = await drawPage(pdf, n, width);
        image = ownBytes(drawn.canvas.toBuffer("image/jpeg", PAGE_IMAGE_QUALITY));
        size = drawn.size;
      } catch (err) {
        console.warn(`[handwritten] page render failed (page ${n}):`, err);
        continue;
      }
      if ((await onPage(n, image, size)) === false) return;
    }
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** The region traced on a canvas: a loop, a box, and an ellipse filled and
    lined `edge` px wide, a haze as its band, `haze` of its width. `at` turns a point in percent
    of the page into the canvas's px, and `unit` is the px of one percent of
    the page's width. */
function paintRegion(
  ctx: SKRSContext2D,
  region: Region,
  at: (x: number, y: number) => [number, number],
  unit: number,
  edge: number,
  fill: boolean,
  haze = 1,
): void {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (region.kind === "stroke") {
    ctx.lineWidth = region.width * unit * haze;
    for (const stroke of region.strokes) {
      const line = stroke.length === 1 ? [stroke[0], stroke[0]] : stroke;
      ctx.beginPath();
      line.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(...at(x, y)) : ctx.lineTo(...at(x, y))));
      // A stroke of one point draws no line: a dot of the band's width.
      if (stroke.length === 1) ctx.lineTo(at(stroke[0][0], stroke[0][1])[0] + 0.01, at(stroke[0][0], stroke[0][1])[1]);
      ctx.stroke();
    }
    return;
  }
  ctx.beginPath();
  if (region.kind === "ellipse") {
    const [cx, cy] = at(region.cx, region.cy);
    const [ex, ey] = at(region.cx + region.rx, region.cy + region.ry);
    ctx.ellipse(cx, cy, Math.abs(ex - cx), Math.abs(ey - cy), 0, 0, Math.PI * 2);
  } else {
    region.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(...at(x, y)) : ctx.lineTo(...at(x, y))));
    ctx.closePath();
  }
  ctx.lineWidth = edge;
  if (fill) ctx.fill();
  ctx.stroke();
}

// How much of the page outside the region a crop keeps: enough to read what
// stands beside the spot, faint enough that the spot is what the model reads.
const OUTSIDE_WASH = 0.8;

/** The circled part of a page image, with a little context around (pad, in
    percent of the page), scaled up so small handwriting reaches the model at
    legible size unless scaleUp is off. A PDF figure's region crops tight and
    keeps the render's own pixels. With `mask`, what the crop holds outside
    the region's own shape is washed toward white: a loop's corners and the
    lines over and under a haze are in the crop's box and not in the region.
    `haze` is the share of a haze's width that stays clear (1 when left out):
    on a page of print the haze is wider than a line (HAZE_CORE).
    Null when the crop fails — the caller still has the whole page. */
export async function cropPageRegion(
  pageImage: Uint8Array,
  region: Region,
  opts: { pad?: number; scaleUp?: boolean; mask?: boolean; haze?: number } = {},
): Promise<Uint8Array | null> {
  try {
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const img = await loadImage(Buffer.from(pageImage));
    // pad: percent of the page.
    const { x, y, width: sw, height: sh } = cropBox(region, img.width, img.height, opts.pad ?? 2.5);
    if (sw < 8 || sh < 8) return null;
    const scale = opts.scaleUp === false ? 1 : Math.max(1, Math.min(4, 700 / Math.max(sw, sh)));
    const canvas = createCanvas(Math.round(sw * scale), Math.round(sh * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, x, y, sw, sh, 0, 0, canvas.width, canvas.height);
    if (opts.mask) {
      const wash = createCanvas(canvas.width, canvas.height);
      const w = wash.getContext("2d");
      w.fillStyle = `rgba(255, 255, 255, ${OUTSIDE_WASH})`;
      w.fillRect(0, 0, wash.width, wash.height);
      w.globalCompositeOperation = "destination-out";
      w.fillStyle = "#000";
      w.strokeStyle = "#000";
      const unit = (img.width / 100) * scale;
      // A loop is drawn by hand, close around the spot: its line's own
      // width more on every side stays clear.
      paintRegion(w, region, (px, py) => [((px / 100) * img.width - x) * scale, ((py / 100) * img.height - y) * scale], unit, unit * 1.2, true, opts.haze);
      ctx.drawImage(wash, 0, 0);
    }
    return new Uint8Array(canvas.toBuffer("image/png"));
  } catch (err) {
    console.warn("[handwritten] page crop failed:", err);
    return null;
  }
}

/** The page image with the region's line drawn on it in orange, so the
    model finds the spot on the whole page. The page as it came when the
    drawing fails. */
export async function outlinePageRegion(pageImage: Uint8Array<ArrayBuffer>, region: Region): Promise<Uint8Array<ArrayBuffer>> {
  try {
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const img = await loadImage(Buffer.from(pageImage));
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const unit = img.width / 100;
    const at = (px: number, py: number): [number, number] => [(px / 100) * img.width, (py / 100) * img.height];
    if (region.kind === "stroke") {
      ctx.strokeStyle = "rgba(240, 120, 40, 0.3)";
      paintRegion(ctx, region, at, unit, 0, false);
    } else {
      ctx.strokeStyle = "rgb(240, 120, 40)";
      paintRegion(ctx, region, at, unit, Math.max(3, unit * 0.35), false);
    }
    return ownBytes(canvas.toBuffer("image/png"));
  } catch (err) {
    console.warn("[handwritten] page outline failed:", err);
    return pageImage;
  }
}

/** The words of one page of the document's stored PDF, from the PDF's own
    text, each with its box in percent of the page, in the PDF's order; and
    the page's height over its width. A run of the PDF's text is one string
    with one box: each of its words takes its share of the box by its
    letters. Words set at an angle keep the box of their start. Null when the
    document has no stored file or holds no such page; no words for a page
    that is a picture (a scan). */
export async function storedPageWords(
  documentId: string,
  n: number,
): Promise<{ words: PageWord[]; aspect: number } | null> {
  return onStoredPdf(documentId, async (pdf) => {
    if (n < 1 || n > pdf.numPages) return null;
    const { Util } = await loadRenderer();
    const page = await pdf.getPage(n);
    try {
      const view = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const words: PageWord[] = [];
      let line = 0;
      let base: number | null = null;
      for (const item of content.items) {
        if (!("str" in item)) continue;
        const m = Util.transform(view.transform, item.transform) as number[];
        const height = Math.hypot(m[2], m[3]) || item.height;
        // A new baseline is a new line, with or without the PDF's own mark.
        if (base !== null && Math.abs(m[5] - base) > height * 0.5) line++;
        base = m[5];
        const runs = [...item.str.matchAll(/\S+/g)];
        const length = Math.max(1, item.str.length);
        for (const run of runs) {
          // A run of CJK characters has no spaces: each character is a word.
          const parts = CJK_RUN.test(run[0]) ? [...run[0]].map((ch, i) => ({ text: ch, from: run.index + i, size: ch.length })) : [{ text: run[0], from: run.index, size: run[0].length }];
          let from = run.index;
          for (const part of parts) {
            words.push({
              text: part.text,
              x: ((m[4] + (from / length) * item.width) / view.width) * 100,
              y: ((m[5] - height) / view.height) * 100,
              width: (((part.size / length) * item.width) / view.width) * 100,
              height: (height / view.height) * 100,
              line,
            });
            from += part.size;
          }
        }
      }
      return { words, aspect: view.height / Math.max(1, view.width) };
    } finally {
      page.cleanup();
    }
  });
}

const CJK_RUN = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

/** PAGE block text. Stored data stays English (SPEC.md §2); source chips and
    the digest read it. */
export function pageBlockText(page: number): string {
  return `Page ${page}`;
}
