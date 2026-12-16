import { db } from "@/lib/db";
import { PAGE_RENDER_REV } from "@/lib/handwritten/page-url";
import {
  PAGE_IMAGE_WIDTH,
  pageImageWidth,
  pdfPageSizes,
  renderPdfPagesJpeg,
  renderStoredPageJpeg,
  type PageSize,
  type RenderWidth,
} from "@/lib/handwritten/pages";

// The stored page images of a handwritten document (SPEC.md §16): PageImage,
// one row per PAGE block. The sizes land with the document, so the reader
// lays the pages out before any image arrives and loads them lazily; the
// renders fill in after the response, in page order (renderPageImages, in
// after()), and the page image route renders any page still missing on its
// first request, then the pages after it. A render reads the PDF by range
// (lib/handwritten/pages.ts), never the whole file. A
// document from before pages were kept gets its sizes on the reader's next
// open (pageSizesFor) and its renders on request, the same way.

// The bytes stay in the row for the block's life: a re-parse recreates the
// blocks, and the cascade drops the rows with them.

// A page draws at its row's width (PageImage.width), the width its size was
// stored at. A new document's sizes are stored at pageImageWidth, wider for
// a panorama and narrower for an endless screenshot; a document stored
// before that rule keeps PAGE_IMAGE_WIDTH, its sizes and every render of it
// (renderRev, a missing render) the same as before. A size stored later for
// an old document (pageSizesFor) is PAGE_IMAGE_WIDTH too. Regions (Circle &
// ask) are percent of the page, so they draw the same at any width.

type PageBlock = { id: string; page: number | null };

async function pageBlocksOf(documentId: string): Promise<PageBlock[]> {
  return db.block.findMany({
    where: { documentId, type: "PAGE" },
    select: { id: true, page: true },
    orderBy: { order: "asc" },
  });
}

/** Every PAGE block's size stored at pageImageWidth, no render: the add
    and a switch to handwritten pages, whose blocks are new. Rows that exist
    stay. */
export async function storePageSizes(documentId: string, bytes: Uint8Array): Promise<void> {
  await storeSizes(await pageBlocksOf(documentId), bytes, pageImageWidth);
}

async function storeSizes(blocks: PageBlock[], bytes: Uint8Array, width: RenderWidth): Promise<void> {
  if (blocks.length === 0) return;
  const sizes = await pdfPageSizes(bytes, width);
  const rows = blocks.flatMap((b) => {
    const size = b.page === null ? undefined : sizes[b.page - 1];
    return size ? [{ blockId: b.id, width: size.width, height: size.height }] : [];
  });
  if (rows.length === 0) return;
  await db.pageImage.createMany({ data: rows, skipDuplicates: true });
}

// Pages render in page order (SPEC.md §16). One run per document per
// process: the add starts it at page 1 with no last page, and the page image
// route starts it at the page after the one it served, for the next
// AHEAD_PAGES pages, so the pages the reader is about to reach are stored
// before the reader reaches them. A call while a run is going moves the run
// to the new page, where the reader now is, and returns.
export const AHEAD_PAGES = 12;

type Run = { next: number; until: number };
const runs = new Map<string, Run>();

/** PAGE blocks without a stored render, rendered and stored in page order
    from page `from` (1 when left out), `pages` pages at most (every page
    when left out). Stops at budgetMs — the route renders the rest on
    request. */
export async function renderPageImages(
  documentId: string,
  opts: { from?: number; pages?: number; budgetMs?: number } = {},
): Promise<void> {
  const next = opts.from ?? 1;
  const until = opts.pages === undefined ? Infinity : next + opts.pages - 1;
  const going = runs.get(documentId);
  if (going) {
    going.next = next;
    going.until = Math.max(going.until, until);
    return;
  }
  const run: Run = { next, until };
  runs.set(documentId, run);
  try {
    const started = Date.now();
    // Pages that did not render: left for their own requests, not tried again here.
    const failed: string[] = [];
    while (opts.budgetMs === undefined || Date.now() - started < opts.budgetMs) {
      // The first page without a render at or after the run's place, read
      // now: a request may have stored pages, or moved the run, since the
      // last one. A run with no last page goes back for the pages before it.
      const block =
        (await nextPageBlock(documentId, run.next, run.until, failed)) ??
        (run.until === Infinity ? await nextPageBlock(documentId, 1, run.next - 1, failed) : null);
      if (!block) return;
      run.next = block.page + 1;
      const rendered = await renderPageImage(documentId, block.id, block.page);
      if (rendered === "no-file") return;
      if (!rendered) failed.push(block.id);
    }
  } finally {
    runs.delete(documentId);
  }
}

/** The first PAGE block without a stored render among pages from..until. */
async function nextPageBlock(
  documentId: string,
  from: number,
  until: number,
  except: string[],
): Promise<{ id: string; page: number } | null> {
  if (until < from) return null;
  const block = await db.block.findFirst({
    where: {
      documentId,
      type: "PAGE",
      id: { notIn: except },
      page: Number.isFinite(until) ? { gte: from, lte: until } : { gte: from },
      OR: [{ pageImage: null }, { pageImage: { data: null } }],
    },
    select: { id: true, page: true },
    orderBy: { page: "asc" },
  });
  return block && block.page !== null ? { id: block.id, page: block.page } : null;
}

// A page two requests want at once renders once: the second waits for the
// first's render.
const rendering = new Map<string, Promise<Uint8Array<ArrayBuffer> | "no-file" | null>>();

/** One page rendered from the document's stored PDF and stored now: the
    route's first request of a page without a render, or with one an older
    renderer drew (PageImage.renderRev), and each page of a run. Null when
    the render failed: a stored image stays as it was. "no-file" when the
    document has no stored file. */
export function renderPageImage(
  documentId: string,
  blockId: string,
  page: number,
): Promise<Uint8Array<ArrayBuffer> | "no-file" | null> {
  const going = rendering.get(blockId);
  if (going) return going;
  const render = (async () => {
    try {
      const width = (await storedWidths([blockId])).get(blockId) ?? PAGE_IMAGE_WIDTH;
      const rendered = await renderStoredPageJpeg(documentId, page, width);
      if (!rendered) return (await hasStoredFile(documentId)) ? null : "no-file";
      await storeRender(blockId, rendered.image, rendered.size);
      return rendered.image;
    } catch (err) {
      console.warn(`[handwritten] page render failed (page ${page}):`, err);
      return null;
    } finally {
      rendering.delete(blockId);
    }
  })();
  rendering.set(blockId, render);
  return render;
}

async function hasStoredFile(documentId: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ has: boolean }[]>`
    SELECT ("fileData" IS NOT NULL) AS has FROM "Document" WHERE "id" = ${documentId}`;
  return rows[0]?.has === true;
}

/** The width each block's page image was sized at, by block id. A block
    without a row draws at PAGE_IMAGE_WIDTH, as before rows held sizes. */
async function storedWidths(blockIds: string[]): Promise<Map<string, number>> {
  const rows = await db.pageImage.findMany({
    where: { blockId: { in: blockIds } },
    select: { blockId: true, width: true },
  });
  return new Map(rows.map((r) => [r.blockId, r.width]));
}

async function storeRender(blockId: string, image: Uint8Array<ArrayBuffer>, size: PageSize): Promise<void> {
  const row = { width: size.width, height: size.height, data: image, renderRev: PAGE_RENDER_REV };
  await db.pageImage.upsert({ where: { blockId }, create: { blockId, ...row }, update: row });
}

/** The stored size per PAGE block, for the reader's layout. Blocks without a
    row (a document from before pages were kept) get theirs from the PDF now,
    once. */
export async function pageSizesFor(
  documentId: string,
  blocks: PageBlock[],
): Promise<Record<string, PageSize>> {
  const pageBlocks = blocks.filter((b) => b.page !== null);
  if (pageBlocks.length === 0) return {};
  const read = async () =>
    db.pageImage.findMany({
      where: { blockId: { in: pageBlocks.map((b) => b.id) } },
      select: { blockId: true, width: true, height: true },
    });
  let rows = await read();
  if (rows.length < pageBlocks.length) {
    const document = await db.document.findUnique({
      where: { id: documentId },
      select: { fileData: true },
    });
    if (document?.fileData) {
      try {
        await storeSizes(pageBlocks, new Uint8Array(document.fileData), PAGE_IMAGE_WIDTH);
        rows = await read();
      } catch (err) {
        console.warn("[handwritten] page sizes failed:", err);
      }
    }
  }
  return Object.fromEntries(rows.map((r) => [r.blockId, { width: r.width, height: r.height }]));
}

// ── Slide pictures (SPEC.md §27) ─────────────────────────────────────────────
// A slides document from Google Drive comes with Drive's own PDF export: one
// page per slide, drawn as Google draws it. Each page renders once and is
// kept as the SLIDE block's PageImage, the picture the reader draws over
// the replica. The PDF bytes are not stored — the document's file is the
// .pptx — so a slide without a stored picture shows its replica alone, and
// the page image route never renders one on request.

type SlideBlock = { id: string; page: number | null };

async function slideBlocksOf(documentId: string): Promise<SlideBlock[]> {
  return db.block.findMany({
    where: { documentId, type: "SLIDE" },
    select: { id: true, page: true },
    orderBy: { order: "asc" },
  });
}

/** Every SLIDE block's picture size stored from the PDF export, no
    render, so the reader knows a picture is coming. */
export async function storeSlidePictureSizes(documentId: string, pdfBytes: Uint8Array): Promise<void> {
  await storeSizes(await slideBlocksOf(documentId), pdfBytes, PAGE_IMAGE_WIDTH);
}

/** Every SLIDE block without a stored picture, rendered from the PDF
    export and stored in slide order. Stops at budgetMs. */
export async function renderSlidePictures(
  documentId: string,
  pdfBytes: Uint8Array,
  opts: { budgetMs?: number } = {},
): Promise<void> {
  const blocks = await slideBlocksOf(documentId);
  if (blocks.length === 0) return;
  const stored = await db.pageImage.findMany({
    where: { blockId: { in: blocks.map((b) => b.id) }, data: { not: null } },
    select: { blockId: true },
  });
  const done = new Set(stored.map((r) => r.blockId));
  const todo = blocks.filter((b) => b.page !== null && !done.has(b.id));
  if (todo.length === 0) return;
  const blockByPage = new Map(todo.map((b) => [b.page as number, b.id]));
  const started = Date.now();
  await renderPdfPagesJpeg(pdfBytes, [...blockByPage.keys()], PAGE_IMAGE_WIDTH, async (page, image, size) => {
    await storeRender(blockByPage.get(page) as string, image, size);
    return opts.budgetMs === undefined || Date.now() - started < opts.budgetMs;
  });
}

/** The stored pictures of a slides document by slide number, for a
    re-parse to carry over: the blocks are recreated under new ids, and the
    PDF export they came from is not kept. */
export async function slidePicturesByPage(
  documentId: string,
): Promise<Map<number, { width: number; height: number; data: Uint8Array | null }>> {
  const rows = await db.pageImage.findMany({
    where: { block: { documentId, type: "SLIDE" } },
    select: { width: true, height: true, data: true, block: { select: { page: true } } },
  });
  const out = new Map<number, { width: number; height: number; data: Uint8Array | null }>();
  for (const row of rows) {
    if (row.block.page !== null) out.set(row.block.page, { width: row.width, height: row.height, data: row.data });
  }
  return out;
}

/** Stored pictures written back onto a re-parsed slides document's new
    SLIDE blocks, by slide number. */
export async function restoreSlidePictures(
  documentId: string,
  pictures: Map<number, { width: number; height: number; data: Uint8Array | null }>,
): Promise<void> {
  if (pictures.size === 0) return;
  const blocks = await slideBlocksOf(documentId);
  for (const block of blocks) {
    const picture = block.page !== null ? pictures.get(block.page) : undefined;
    if (!picture) continue;
    const data = picture.data ? Buffer.from(picture.data) : null;
    await db.pageImage.upsert({
      where: { blockId: block.id },
      create: { blockId: block.id, width: picture.width, height: picture.height, data },
      update: { width: picture.width, height: picture.height, data },
    });
  }
}
