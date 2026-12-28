import { createHash } from "node:crypto";
import { Prisma, type Document } from "@prisma/client";
import { carryContents } from "@/lib/contents";
import { db } from "@/lib/db";
import { deriveBlocks, ensureBlockIds, hasBlockIds } from "@/lib/docs/blocks";
import { richTextFromImport, type ImportFigure, type ImportKind } from "@/lib/docs/import";
import { importPageEditorOn } from "@/lib/docs/import-switch";
import { sanitizeRichText, type PageSetup, type RichNode } from "@/lib/docs/schema";
import { syncRichText } from "@/lib/docs/sync";
import { keepNamedVersion } from "@/lib/docs/versions";
import type { TFunc } from "@/lib/i18n/dictionaries";
import { serverT } from "@/lib/i18n/server";
import { tidyPastedArticle } from "@/lib/parse/tidy-paste";
import { classifyPdf, pdfShape, textLayerEmpty } from "@/lib/handwritten/classify";
import { CONVERT_MAX_PAGES, transcribePages } from "@/lib/handwritten/convert";
import { featureConfigured } from "@/lib/feature-models";
import { storePageSizes } from "@/lib/handwritten/page-images";
import { pageBlockText, pdfPageCount } from "@/lib/handwritten/pages";
import {
  PdfPagesError,
  pdfPagesOf,
  rangePages,
  storedPdfPages,
  type PageRange,
  type PdfPages,
} from "@/lib/pdf-pages";
import { parsePdf } from "@/lib/parse/pdf";
import { auditFiguresWithJev } from "@/lib/parse/figure-audit";
import { wallOf } from "@/lib/parse/page-kind";
import { restoreFigures } from "@/lib/parse/figures";
import { layoutBlocks } from "@/lib/parse/layout";
import { DEFAULT_PARSE_MODEL, QUICK_PARSE_MODEL, type ParseModel } from "@/lib/parse/model";
import { hedgedPass } from "@/lib/parse/hedge";
import { PARSE_THOROUGH_MS } from "@/lib/derive/config";
import { pruneReferences } from "@/lib/parse/references";
import { browserConfigured } from "@/lib/browser";
import { needsBrowserRender, renderIfNeeded, type RenderReport } from "@/lib/parse/render-page";
import { visionCheck, visionCheckPossible, type VisionCheckReport } from "@/lib/parse/vision-check";
import { splitBlocks, splitPartCount } from "@/lib/parse/split";
import { selectCore, selectCoreBlocks, structureBlocks } from "@/lib/parse/structure";
import { fetchPage, FetchPageError, hostOf, type FetchedPage } from "@/lib/parse/fetch-page";
import { parseFetchedPage, parseHtmlContent, resolveContentsLinks } from "@/lib/parse/url";
import {
  PARSER_VERSION,
  type DocumentReference,
  type MediaCheck,
  type ParsedBlock,
  type ParsedDocument,
} from "@/lib/parse/types";
import { markdownFileText, parseMarkdownDocument } from "@/lib/parse/markdown-document";
import { parseDocx } from "@/lib/parse/docx";
import { sniffOfficeFile } from "@/lib/parse/office";
// The routes load this module per request (see /api/documents), so the
// sniff that decides a file's parser rides with it: jsdom must not load
// with a route module.
export { isZipBytes, sniffOfficeFile } from "@/lib/parse/office";
import { parseSlides, type SlideImageStore } from "@/lib/parse/slides";
import { followRows, moveAnchors } from "@/lib/reparse/apply";
import { carriedIds as carriedRowIds, mapBlocks, withCarried } from "@/lib/reparse/map";
import { parseSheetsFile } from "@/lib/parse/sheets";
import {
  restoreSlidePictures,
  slidePicturesByPage,
  storeSlidePictureSizes,
} from "@/lib/handwritten/page-images";

// Ingest progress, reported to the caller as each stage starts. A repeated stage
// updates the detail line ("148 figures · 152 equations").
// PDF stages: parse, save. URL stages: fetch, extract, select, structure, layout, save.
// The upload assistant's review streams fetch, extract, review.
export type IngestStage =
  | "parse"
  | "save"
  | "fetch"
  | "extract"
  | "select"
  | "structure"
  | "layout"
  | "check"
  | "review";
export type OnIngestProgress = (stage: IngestStage, detail?: string) => void;

// The choices from the upload assistant (SPEC.md §15). pages and convert are
// the PDF directives the box's import pick sets (SPEC.md §16): pages imports
// the PDF as handwritten pages without judging it; convert false keeps
// conversion off — the pages stay as they are. The import is faithful: no
// option steers what the parse keeps or drops.
export type IngestOptions = {
  split?: boolean;
  pages?: boolean;
  convert?: boolean;
  // The PDF's pages the reader chose in the add dialog (SPEC.md §15): the
  // add imports those pages alone. Absent: every page.
  pdfPages?: PageRange[];
  // A PDF fetched from a link keeps the link as its source: the add asks
  // before the same link adds again (lib/documents/duplicates.ts).
  sourceUrl?: string;
  // When the model passes must be done, epoch ms (modelPassDeadline): a pass
  // that cannot finish in time aborts or is skipped, and the mechanical parse
  // stands (SPEC.md §2). Absent: no budget.
  deadline?: number;
};

// The time the model passes may use in one request: the route's limit less
// the fetch, the parse, the save, and a margin. Epoch ms.
export function modelPassDeadline(maxDurationSeconds: number): number {
  return Date.now() + Math.max(30, maxDurationSeconds - 45) * 1000;
}

// A pass needs at least this long to answer; with less left it is skipped.
const PASS_MIN_MS = 20_000;

// A pass's abort signal against the deadline: undefined without a budget,
// null when the budget is spent (skip the pass), else a signal that aborts
// the call at the deadline.
export function modelPassSignal(deadline: number | undefined): AbortSignal | null | undefined {
  if (deadline === undefined) return undefined;
  const remaining = deadline - Date.now();
  if (remaining < PASS_MIN_MS) return null;
  return AbortSignal.timeout(remaining);
}

// A split part's sourceUrl carries this marker plus its part number, so parts
// stay distinct and never re-parse (a re-parse would paste the whole
// page over one part).
export const SPLIT_URL_MARKER = "#unitos-part-";

// URL blocks pass through two model passes (SPEC.md §2): the core pass
// separates the article from page chrome, then the layout pass reads the
// page's HTML beside what survives and lays it out as the page does — the
// structure pass's work (drop, retype, merge) included. Without the page's
// html the structure pass runs alone. Each pass gets the request's time
// budget: past it a pass is skipped and the blocks stand. References prune
// afterwards: a link reference whose citing blocks were dropped was chrome,
// not a citation.
/** The model passes over a URL's mechanical blocks (SPEC.md §2): the core
    pass, then the layout pass on the page's html (the structure pass
    without it), then the figures the passes dropped between survivors
    restored. choice: the model to run on, the parse model by default
    (scripts/parse-compare.ts runs two). */
export async function refineUrlBlocks(
  parsed: ParsedDocument,
  onProgress: OnIngestProgress | undefined,
  opts: { deadline?: number; pageHtml: string | null; url: string; choice?: ParseModel },
) {
  const { deadline, pageHtml, url, choice } = opts;
  let blocks = parsed.blocks;
  let font: ParsedDocument["font"] | undefined;
  // The thorough window (lib/parse/hedge.ts): the core pass and the layout
  // pass share it. A caller's own choice of model runs as it is, one call
  // per pass.
  const thoroughUntil = Date.now() + PARSE_THOROUGH_MS;
  const choiceOf = (speed: "thorough" | "quick") => (speed === "quick" ? QUICK_PARSE_MODEL : DEFAULT_PARSE_MODEL);
  onProgress?.("select");
  const coreSignal = modelPassSignal(deadline);
  if (coreSignal === null) console.warn("[ingest] core pass skipped: the time budget is spent");
  else if (choice) blocks = await selectCoreBlocks(blocks, parsed.title, coreSignal, choice);
  else {
    const walked = blocks;
    const core = await hedgedPass({
      run: (speed, signal) => selectCore(walked, parsed.title, signal, choiceOf(speed)),
      thoroughUntil,
      signal: coreSignal,
      label: "core",
    });
    if (core) blocks = core.value;
  }
  onProgress?.("structure");
  const signal = modelPassSignal(deadline);
  if (signal === null) console.warn("[ingest] layout pass skipped: the time budget is spent");
  else if (pageHtml && choice) {
    onProgress?.("layout");
    const laid = await layoutBlocks({ blocks, title: parsed.title, pageHtml, url, signal, choice });
    blocks = laid.blocks;
    font = laid.font;
  } else if (pageHtml) {
    onProgress?.("layout");
    const kept = blocks;
    const laid = await hedgedPass({
      run: async (speed, own) => {
        const answer = await layoutBlocks({ blocks: kept, title: parsed.title, pageHtml, url, signal: own, choice: choiceOf(speed) });
        return answer.failed ? null : answer;
      },
      thoroughUntil,
      signal,
      label: "layout",
    });
    if (laid) {
      console.log(`[ingest] layout: the ${laid.by} call's answer`);
      blocks = laid.value.blocks;
      font = laid.value.font;
    }
  } else blocks = await structureBlocks(blocks, parsed.title, signal, choice);
  // The passes reference blocks by index: a figure dropped between two
  // blocks that survived is restored (lib/parse/figures.ts restoreFigures).
  blocks = restoreFigures(parsed.blocks, blocks);
  // The vision check (lib/parse/vision-check.ts): the page and the reader's
  // rendering of the blocks, pictured in a browser and compared by the
  // vision model. Where it cannot run, the blocks stand and the report says why.
  let check: VisionCheckReport | null = null;
  if (pageHtml && (await visionCheckPossible(blocks))) {
    onProgress?.("check");
    const checked = await visionCheck({
      url,
      blocks,
      title: parsed.title,
      columnWidth: parsed.columnWidth,
      font: parsed.font ?? font ?? null,
      deadline,
      onProgress: (detail) => onProgress?.("check", detail),
    });
    blocks = checked.blocks;
    check = checked.report;
  }
  const references = pruneReferences(
    blocks,
    parsed.references ?? [],
    parsed.formalReferences ?? 0,
  );
  return { blocks, references, font, check };
}

// The final figure check, reported with the save stage so the upload
// assistant and the document bar can show it: how many figures, the captions
// whose figure the parse did not load, whether the page draws figures with
// scripts that no configured browser could render, why a browser render
// that ran did not deliver (the reasons a caption stands alone;
// lib/parse/render-page.ts), and the media check (SPEC.md §15): how many
// images, videos, and charts the page's content holds and the names of
// those no block carries. blockDocument "size": the size guard kept the
// document out of the page editor (SPEC.md §29), and the done line says so.
async function saveDetail(
  blocks: ParsedBlock[],
  opts: {
    scriptedFigures?: boolean;
    render?: RenderReport | null;
    media?: MediaCheck;
    check?: VisionCheckReport | null;
    title?: string | null;
    blockDocument?: BlockDocumentReason | null;
  } = {},
): Promise<string> {
  const { scriptedFigures = false, render = null, media, check = null, title = null, blockDocument = null } = opts;
  const audit = await auditFiguresWithJev(blocks, title);
  return JSON.stringify({
    figures: audit.figures,
    captionsWithoutFigure: audit.captionsWithoutFigure,
    scriptedFigures,
    renderError: render?.error ?? null,
    ...(media ? { media: media.onPage, mediaLost: media.lost } : {}),
    ...(check ? { visionCheck: check } : {}),
    ...(blockDocument ? { blockDocument } : {}),
  });
}

// ── Imports (SPEC.md §29) ───────────────────────────────────────────────────
// A PDF judged an article, a web page, a Markdown or text file, and a Word
// file become an import: rich text that opens in the page editor. The converter
// (lib/docs/import.ts) turns the parse's blocks into the rich text; the Block
// rows are derived from it in the same transaction (lib/docs/sync.ts, bulk),
// so the first save changes only the paragraph typed in.

// The size guard: past either, an import stays a block document and the
// done line says so. Every save sends the whole rich text and every row, so
// a document past these is slow to open, type in, and save.
export const IMPORT_MAX_ROWS = 1_500;
export const IMPORT_MAX_JSON_BYTES = 1_500_000;

/** Why an import stays a block document: the size guard. */
type BlockDocumentReason = "size";

/** The save stage detail of an add with no figure check (a PDF): only the
    size guard's line, when it kept a block document. */
function blockDocumentDetail(reason: BlockDocumentReason | null): string | undefined {
  return reason ? JSON.stringify({ blockDocument: reason }) : undefined;
}

// An import's writes: the rich text, its figures, and the rows in one
// transaction, as long as a bulk save may take (lib/docs/sync.ts).
const IMPORT_TX_MS = 120_000;

/** The page's look an import's named styles take (a PDF's, a Word file's),
    and the page a PDF's title stands on. */
type PageLook = Pick<ParsedDocument, "bodyFont" | "titleFont" | "titleAlign" | "titleStyles" | "titleLines" | "titlePage">;
const pageLook = (parsed: PageLook): PageLook => ({ bodyFont: parsed.bodyFont, titleFont: parsed.titleFont, titleAlign: parsed.titleAlign, titleStyles: parsed.titleStyles, titleLines: parsed.titleLines, titlePage: parsed.titlePage });

/** A parse as an import: the rich text, the figure media, the page setup. */
type Converted = { richText: RichNode; figures: ImportFigure[]; pageSetup: PageSetup };

/** The parse's blocks as an import, or "size" when the size guard keeps
    them a block document. titleFromOriginal: the title came from the
    original (the PDF's title, the page's, the front matter's), so the
    rich text opens with it in the Title style. The page's look (a PDF's,
    a Word file's) sets the named styles. firstPage: the first of a PDF's
    chosen pages (SPEC.md §15). */
function convertImport(
  input: {
    kind: ImportKind;
    title: string;
    titleFromOriginal: boolean;
    blocks: ParsedBlock[];
    pageSize?: { width: number; height: number };
    firstPage?: number;
  } & PageLook,
): Converted | "size" {
  // Contents entries point at their headings' orders; the converter links
  // them to the headings' block ids.
  const out = richTextFromImport({ ...input, blocks: resolveContentsLinks(input.blocks) });
  if (out.size.rows > IMPORT_MAX_ROWS || out.size.json > IMPORT_MAX_JSON_BYTES) return "size";
  // Past the node limit the sanitizer refuses the document: the guard holds.
  const clean = sanitizeRichText(out.richText);
  if (!clean) return "size";
  return {
    richText: hasBlockIds(clean) ? clean : ensureBlockIds(clean),
    figures: out.figures,
    pageSetup: out.pageSetup,
  };
}

/** The figure media of an import, written before its rows: the save's
    figure check drops a figure object whose media is not the document's. */
async function createFigureMedia(tx: Prisma.TransactionClient, documentId: string, figures: ImportFigure[]) {
  if (figures.length === 0) return;
  await tx.figureMedia.createMany({
    data: figures.map((f) => ({
      id: f.mediaId,
      documentId,
      html: f.html,
      caption: f.caption,
      page: f.page,
      region: f.region === null ? Prisma.DbNull : (f.region as unknown as Prisma.InputJsonValue),
    })),
  });
}

/** An import: the document with its rich text and page setup, its figure
    media, its Block rows derived from the rich text (no history rows), and
    the rich text kept as the version "Imported", in one transaction. */
async function createImportedDocument(data: {
  title: string;
  sourceUrl?: string;
  fileHash?: string;
  fileData?: Uint8Array<ArrayBuffer>;
  converted: Converted;
  pageLabels?: string[];
  pdfPages?: PdfPages | null;
  references?: DocumentReference[];
  font?: ParsedDocument["font"];
  columnWidth?: number;
  render?: RenderReport | null;
  userId: string | null;
}): Promise<Document> {
  const t = await serverT();
  const { converted } = data;
  return db.$transaction(
    async (tx) => {
      const document = await tx.document.create({
        data: {
          title: data.title,
          sourceUrl: data.sourceUrl,
          fileHash: data.fileHash,
          fileData: data.fileData,
          parserVersion: PARSER_VERSION,
          references: data.references,
          font: data.font,
          columnWidth: data.columnWidth,
          ...renderColumns(data.render ?? null),
          richText: converted.richText as unknown as Prisma.InputJsonValue,
          pageSetup: converted.pageSetup as unknown as Prisma.InputJsonValue,
          pageLabels: data.pageLabels,
          ...pdfPagesColumn(data.pdfPages),
        },
      });
      await createFigureMedia(tx, document.id, converted.figures);
      // The rows, and importRev at the revision this write makes.
      const synced = await syncRichText({
        tx,
        documentId: document.id,
        userId: data.userId,
        baseRev: null,
        richText: converted.richText,
        bulk: true,
      });
      if (!synced.ok) throw new Error(`The import could not be saved (${synced.reason})`);
      await keepNamedVersion(tx, document.id, t("api.importVersionName"));
      await claimCapturedImages(tx, document.id, converted.figures);
      return document;
    },
    { timeout: IMPORT_TX_MS, maxWait: 15_000 },
  );
}

// ── Every add is its own document (SPEC.md §13, §14) ───────────────────────
// An add never hands out a document already stored: the same file or address
// added again parses again into a new document. The add routes ask the
// reader first when the account already has one (lib/documents/duplicates.ts).
// `deduped` stays in the results, always false, so the routes' answers keep
// their shape.

/** The chosen pages' column (Document.pdfPages), written only when pages
    were chosen: null is every page. */
function pdfPagesColumn(pdfPages: PdfPages | null | undefined): { pdfPages?: Prisma.InputJsonValue } {
  return pdfPages ? { pdfPages } : {};
}

/** The chosen pages as the document keeps them, checked against the PDF:
    a page past its last fails the add (PdfPagesError); every page chosen
    is every page (null). */
async function chosenPdfPages(bytes: Uint8Array, ranges: PageRange[] | undefined): Promise<PdfPages | null> {
  if (!ranges || ranges.length === 0) return null;
  const pageCount = await pdfPageCount(bytes);
  if (ranges[ranges.length - 1][1] > pageCount) throw new PdfPagesError(pageCount);
  return pdfPagesOf(ranges, pageCount);
}

/** The PDF's pages a document holds, 1-based: its chosen pages, else every page. */
function documentPages(pdfPages: PdfPages | null, pageCount: number): number[] {
  return pdfPages ? rangePages(pdfPages.ranges) : Array.from({ length: pageCount }, (_, i) => i + 1);
}

/** An import edited since it was imported: its rich text moved past the
    revision the import, or its last re-parse, stored. */
export function importEdited(document: { richText: unknown; richTextRev: number; importRev: number | null }): boolean {
  return document.richText !== null && document.importRev !== null && document.richTextRev > document.importRev;
}

/** A re-parse would replace an import's edits, and the reader has not said
    yes (replaceEdits): the re-parse route answers 409 "edited", and a
    silent run stops. */
export class ImportEditedError extends Error {
  constructor() {
    super("The import was edited after it was imported");
    this.name = "ImportEditedError";
  }
}

// The render's state as the document stores it: when a browser render last
// ran for the document, and why it did not deliver. No render: both null,
// so the reader tries one on open once a browser is configured.
function renderColumns(render: RenderReport | null) {
  return {
    figureRenderAt: render?.attempted ? new Date() : null,
    figureRenderError: render?.attempted ? render.error : null,
  };
}

/** Does the page draw figures with scripts that this deployment cannot
    render: scripted charts in the static page and no browser configured. */
function unrenderedScripts(fetched: FetchedPage): boolean {
  return fetched.kind === "html" && !browserConfigured() && needsBrowserRender(fetched.html);
}

// Each split part keeps only the references its own blocks cite.
function referencesForPart(
  blocks: ParsedBlock[],
  references: DocumentReference[],
): DocumentReference[] | undefined {
  const cited = new Set(blocks.flatMap((b) => (b.citations ?? []).map((c) => c.refId)));
  const kept = references.filter((r) => cited.has(r.id));
  return kept.length > 0 ? kept : undefined;
}

// Contents links resolve here, after every pass that drops or merges blocks:
// each entry's targetOrder is the order of its heading, and the in-memory
// fragments never reach the database.
async function createDocumentWithBlocks(data: {
  title: string;
  sourceUrl?: string;
  fileHash?: string;
  fileData?: Uint8Array<ArrayBuffer>;
  blocks: ParsedBlock[];
  references?: DocumentReference[];
  font?: ParsedDocument["font"];
  columnWidth?: number;
  render?: RenderReport | null;
  // Slides and sheets (SPEC.md §27): the stored file's format.
  format?: ParsedDocument["format"];
  pdfPages?: PdfPages | null;
}) {
  const blocks = resolveContentsLinks(data.blocks);
  return db.$transaction(async (tx) => {
    const document = await tx.document.create({
      data: {
        title: data.title,
        sourceUrl: data.sourceUrl,
        fileHash: data.fileHash,
        fileData: data.fileData,
        parserVersion: PARSER_VERSION,
        references: data.references,
        font: data.font,
        columnWidth: data.columnWidth,
        format: data.format,
        ...renderColumns(data.render ?? null),
        ...pdfPagesColumn(data.pdfPages),
      },
    });
    await tx.block.createMany({
      data: blocks.map((b, i) => ({
        documentId: document.id,
        order: i,
        type: b.type,
        text: b.text,
        html: b.html,
        page: b.page,
        region: b.region,
        citations: b.citations,
        styles: b.styles,
        links: b.links,
      })),
    });
    await claimCapturedImages(tx, document.id, blocks);
    return document;
  });
}

// An image the parse stored itself (a captured chart animation,
// lib/parse/render-page.ts; a slide's picture, lib/parse/slides.ts)
// belongs to the document whose block carries it — as an <img src> or as
// a CSS background url(): it goes with the document, and a re-parse
// replaces it.
const OWN_IMAGE_SRC_RX = /(?:\ssrc="|url\()\/api\/images\/([A-Za-z0-9_-]+)/g;

function capturedImageIds(blocks: { html?: string | null }[]): string[] {
  const ids = new Set<string>();
  for (const block of blocks) {
    for (const match of (block.html ?? "").matchAll(OWN_IMAGE_SRC_RX)) ids.add(match[1]);
  }
  return [...ids];
}

async function claimCapturedImages(
  tx: Pick<typeof db, "imageAsset">,
  documentId: string,
  blocks: { html?: string | null }[],
) {
  const ids = capturedImageIds(blocks);
  if (ids.length === 0) return;
  await tx.imageAsset.updateMany({ where: { id: { in: ids }, documentId: null }, data: { documentId } });
}

// A handwritten document: no text blocks — one PAGE block per PDF page it
// holds (every page, or the chosen pages), the bytes kept for the page image
// route, Highlight & ask, and conversion (SPEC.md §16).
async function createHandwrittenDocument(data: {
  title: string;
  sourceUrl?: string;
  fileHash: string;
  fileData: Uint8Array<ArrayBuffer>;
  pages: number[];
  pdfPages: PdfPages | null;
  convert: boolean;
  // A scan whose read failed in the add (SPEC.md §16): the reason, kept as
  // the conversion's failure, so the strip under the pages shows it with Retry.
  readError?: string;
}) {
  return db.$transaction(async (tx) => {
    const document = await tx.document.create({
      data: {
        title: data.title,
        sourceUrl: data.sourceUrl,
        fileHash: data.fileHash,
        fileData: data.fileData,
        parserVersion: PARSER_VERSION,
        handwritten: true,
        // OFF records the reader's "do not convert": nothing auto-starts, the
        // strip offers Convert to text (SPEC.md §16). FAILED: a scan's read
        // failed in the add; nothing auto-starts, the strip offers Retry.
        conversionStatus: data.readError !== undefined ? "FAILED" : data.convert ? "NONE" : "OFF",
        conversionError: data.readError ?? null,
        ...pdfPagesColumn(data.pdfPages),
      },
    });
    await tx.block.createMany({ data: pageBlockRows(document.id, data.pages) });
    return document;
  });
}

// The page sizes are the reader's layout (SPEC.md §16); a failure here
// leaves the pages sizeless, never the document unsaved.
async function storePageSizesQuietly(documentId: string, bytes: Uint8Array): Promise<void> {
  try {
    await storePageSizes(documentId, bytes);
  } catch (err) {
    console.warn("[handwritten] page sizes failed:", err);
  }
}

/** A scan of print read off its page images into text blocks (SPEC.md §16),
    the add's progress reporting the pages read; the model calls stop at the
    deadline. The reason when the read fails: no model, the time up, a batch
    that did not convert, a page that did not render, no text found. */
async function readScan(
  bytes: Uint8Array,
  pages: number[],
  opts: { userId: string | null; deadline?: number; onProgress?: OnIngestProgress },
): Promise<{ ok: true; blocks: ParsedBlock[] } | { ok: false; error: string }> {
  const t = await serverT();
  if (!(await featureConfigured("convert"))) return { ok: false, error: t("api.scanNoModel") };
  const signal = modelPassSignal(opts.deadline);
  if (signal === null) return { ok: false, error: "The time to read the pages ran out" };
  const total = Math.min(pages.length, CONVERT_MAX_PAGES);
  opts.onProgress?.("parse", t("api.readingScan", { done: 0, total }));
  try {
    const rows = await transcribePages(bytes, pages, {
      userId: opts.userId,
      kind: "scan",
      signal,
      onPages: (done) => opts.onProgress?.("parse", t("api.readingScan", { done, total })),
    });
    return { ok: true, blocks: rows.map((r) => ({ type: r.type, text: r.text, html: r.html ?? undefined, page: r.page })) };
  } catch (err) {
    console.warn("[scan] read failed:", err);
    return { ok: false, error: err instanceof Error ? err.message : "The pages did not read" };
  }
}

/** One PAGE row for each page, 1-based, in order. */
function pageBlockRows(documentId: string, pages: number[]) {
  return pages.map((page, i) => ({
    documentId,
    order: i,
    type: "PAGE" as const,
    text: pageBlockText(page),
    page,
  }));
}

// Upload path. Every upload parses into a new document, a re-upload too.
// Import PDF judges each PDF (SPEC.md §16): a computer-text article parses to
// text blocks; rough handwritten notes and drawings become a handwritten
// document. opts.pages skips the judgment — the PDF imports as handwritten
// pages because the instructions said so; opts.convert false marks conversion
// OFF, so the caller starts nothing. The caller starts conversion for a
// handwritten document with conversionStatus NONE. With instructions, the
// structure pass runs over the parsed blocks — the other lever instructions
// have on a PDF (§15); userId is who the classification records usage under.
// opts.pdfPages: the pages the reader chose (§15); the document holds those
// pages alone, as an article or as handwritten pages, and keeps the choice.
export async function ingestPdf(
  bytes: Uint8Array<ArrayBuffer>,
  filename: string,
  onProgress?: OnIngestProgress,
  opts: IngestOptions = {},
  userId: string | null = null,
) {
  const fileHash = createHash("sha256").update(bytes).digest("hex");
  const pdfPages = await chosenPdfPages(bytes, opts.pdfPages);

  onProgress?.("parse");
  const parsed = await parsePdf(bytes, { pages: pdfPages ? rangePages(pdfPages.ranges) : undefined });
  const pages = documentPages(pdfPages, pdfPages?.count ?? (await pdfPageCount(bytes)));
  // An article whose parse holds no text adds as its pages (pdfShape).
  const kind = opts.pages
    ? "handwritten"
    : pdfShape(await classifyPdf(bytes, parsed.blocks, pages, userId, parsed.layerChars), parsed.blocks);
  // A scan of print reads off its page images into text, and goes on as an
  // article (SPEC.md §16). A read that fails leaves the PDF as its pages,
  // the reason on the strip under them and in the box.
  const read = kind === "scan" ? await readScan(bytes, pages, { userId, deadline: opts.deadline, onProgress }) : null;
  if (kind === "handwritten" || (read && !read.ok)) {
    const readError = read && !read.ok ? read.error : undefined;
    // The save detail says the document is pages: the box waits for them
    // and for their conversion before it opens (SPEC.md §15).
    onProgress?.("save", JSON.stringify({ pages: pages.length }));
    const document = await createHandwrittenDocument({
      title: filename.replace(/\.pdf$/i, ""),
      sourceUrl: opts.sourceUrl,
      fileHash,
      fileData: bytes,
      pages,
      pdfPages,
      convert: opts.convert !== false,
      readError,
    });
    await storePageSizesQuietly(document.id, bytes);
    return { document, deduped: false };
  }
  const title = parsed.title ?? filename.replace(/\.pdf$/i, "");
  const blocks = read?.ok ? read.blocks : parsed.blocks;
  // An article is an import while the switch is on: pages at the PDF's
  // size, its page numbers at the lines where its pages begin.
  const converted = (await importPageEditorOn())
    ? convertImport({
        kind: "pdf",
        title,
        titleFromOriginal: Boolean(parsed.title),
        blocks,
        pageSize: parsed.pageSize,
        firstPage: pages[0],
        ...pageLook(parsed),
      })
    : null;
  onProgress?.("save", blockDocumentDetail(converted === "size" ? "size" : null));
  const document =
    converted && converted !== "size"
      ? await createImportedDocument({
          title,
          sourceUrl: opts.sourceUrl,
          fileHash,
          fileData: bytes,
          converted,
          pageLabels: parsed.pageLabels,
          pdfPages,
          userId,
        })
      : await createDocumentWithBlocks({
          title,
          sourceUrl: opts.sourceUrl,
          fileHash,
          fileData: bytes,
          blocks,
          pdfPages,
        });
  return { document, deduped: false };
}

/** Are these bytes a PDF: the file starts with its magic. A stored file
    that is not a PDF is a Word file (sniffOfficeFile) or a Markdown file. */
export function isPdfBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-";
}

// Markdown upload path (SPEC.md §2). A new document per add; the
// bytes are kept for re-parse. The file parses through the URL walk, no
// model pass.
export async function ingestMarkdown(
  bytes: Uint8Array<ArrayBuffer>,
  filename: string,
  onProgress?: OnIngestProgress,
  opts: IngestOptions = {},
  userId: string | null = null,
) {
  const fileHash = createHash("sha256").update(bytes).digest("hex");

  onProgress?.("parse");
  const parsed = await parseMarkdownDocument(markdownFileText(bytes), filename);
  const title = parsed.title ?? filename;
  const blocks = parsed.blocks;
  // A text file is an import while the switch is on: pageless.
  const converted = (await importPageEditorOn())
    ? convertImport({ kind: "markdown", title, titleFromOriginal: !parsed.titleFromFile, blocks })
    : null;
  onProgress?.(
    "save",
    await saveDetail(blocks, {
      media: parsed.mediaCheck,
      title,
      blockDocument: converted === "size" ? "size" : null,
    }),
  );
  const document =
    converted && converted !== "size"
      ? await createImportedDocument({
          title,
          sourceUrl: opts.sourceUrl,
          fileHash,
          fileData: bytes,
          converted,
          references: parsed.references,
          userId,
        })
      : await createDocumentWithBlocks({
          title,
          sourceUrl: opts.sourceUrl,
          fileHash,
          fileData: bytes,
          blocks,
          references: parsed.references,
        });
  return { document, deduped: false };
}

// Word upload path (SPEC.md §30): a .docx parses into blocks from its own
// structure (lib/parse/docx.ts), no model pass, and adds as a Markdown file
// does: an import while the switch is on, pageless; else a block document.
// A new document per add; the bytes are kept for re-parse. Its pictures are
// stored as images of the document, every one claimed by it (a picture in a
// table cell is no figure object an import's claim would find).
export async function ingestDocx(
  bytes: Uint8Array<ArrayBuffer>,
  filename: string,
  onProgress?: OnIngestProgress,
  opts: IngestOptions = {},
  userId: string | null = null,
) {
  const fileHash = createHash("sha256").update(bytes).digest("hex");

  onProgress?.("parse");
  const store = slideImageStore(userId);
  const pictures: { html: string }[] = [];
  const parsed = await parseDocx(bytes, filename, {
    storeImage: async (data, mimeType) => {
      const url = await store(data, mimeType);
      if (url) pictures.push({ html: `<img src="${url}">` });
      return url;
    },
  });
  const title = parsed.title ?? filename.replace(/\.docx$/i, "");
  const blocks = parsed.blocks;
  // A Word file with no words and no pictures adds nothing
  // (lib/parse/ingest-error.ts says so).
  if (blocks.length === 0) throw new Error("Could not extract readable content");
  const converted = (await importPageEditorOn())
    ? convertImport({ kind: "docx", title, titleFromOriginal: !parsed.titleFromFile, blocks, ...pageLook(parsed) })
    : null;
  onProgress?.("save", await saveDetail(blocks, { title, blockDocument: converted === "size" ? "size" : null }));
  const document =
    converted && converted !== "size"
      ? await createImportedDocument({ title, sourceUrl: opts.sourceUrl, fileHash, fileData: bytes, converted, userId })
      : await createDocumentWithBlocks({ title, sourceUrl: opts.sourceUrl, fileHash, fileData: bytes, blocks });
  await claimCapturedImages(db, document.id, pictures);
  return { document, deduped: false };
}

// ── Slides and sheets (SPEC.md §27) ─────────────────────────────────────────

// The reader's column for a slides document: the replica scales to the
// column, so a wide column shows a slide large enough to read; sheets take
// the widest column, and the pane caps it.
const SLIDES_COLUMN_WIDTH = 960;
const SHEETS_COLUMN_WIDTH = 1600;

/** A slide's pictures stored as images of the document (claimed on save,
    like a captured chart). */
function slideImageStore(userId: string | null): SlideImageStore {
  return async (bytes, mimeType) => {
    const image = await db.imageAsset.create({
      data: { mimeType, size: bytes.length, data: Buffer.from(bytes), userId },
      select: { id: true },
    });
    return `/api/images/${image.id}`;
  };
}

export type SlidesIngestOptions = IngestOptions & {
  // Drive's PDF export of the same file (SPEC.md §14): one page per slide,
  // the picture the reader draws over each replica. The sizes are stored
  // with the document; the caller renders the pages after the response
  // (renderSlidePictures).
  picture?: Uint8Array;
};

// Slides upload path (SPEC.md §27): a .pptx, or a Google Slides file Drive
// exported as one. A new document per add; the bytes are kept for
// re-parse. No model pass: the parse is the file's own structure.
export async function ingestSlides(
  bytes: Uint8Array<ArrayBuffer>,
  filename: string,
  onProgress?: OnIngestProgress,
  opts: SlidesIngestOptions = {},
  userId: string | null = null,
) {
  const fileHash = createHash("sha256").update(bytes).digest("hex");

  onProgress?.("parse");
  const parsed = await parseSlides(bytes, filename, {
    storeImage: slideImageStore(userId),
    picture: opts.picture !== undefined,
  });
  onProgress?.("save");
  const document = await createDocumentWithBlocks({
    title: parsed.title ?? filename.replace(/\.pptx$/i, ""),
    sourceUrl: opts.sourceUrl,
    fileHash,
    fileData: bytes,
    blocks: parsed.blocks,
    format: "slides",
    columnWidth: SLIDES_COLUMN_WIDTH,
  });
  if (opts.picture) {
    try {
      await storeSlidePictureSizes(document.id, opts.picture);
    } catch (err) {
      console.warn("[slides] picture sizes failed:", err);
    }
  }
  return { document, deduped: false };
}

async function parseSheetsBytes(bytes: Uint8Array, filename: string, userId: string | null, storedGrid?: string): Promise<ParsedDocument> {
  return parseSheetsFile(bytes, filename, { storeImage: slideImageStore(userId), storedGrid });
}

/** A sheets document's first SHEET block's text: a re-parse of a delimited
    file reads it with the delimiter that gives this grid back (a .tsv
    keeps its tabs though its title has no extension). */
async function storedGrid(documentId: string): Promise<string | undefined> {
  const block = await db.block.findFirst({ where: { documentId, type: "SHEET" }, orderBy: { order: "asc" }, select: { text: true } });
  return block?.text;
}

// Sheets upload path (SPEC.md §27): a .xlsx, a Google Sheets file Drive
// exported as one, or a .csv/.tsv. A new document per add; the bytes are
// kept for re-parse. No model pass.
export async function ingestSheets(
  bytes: Uint8Array<ArrayBuffer>,
  filename: string,
  onProgress?: OnIngestProgress,
  opts: IngestOptions = {},
  userId: string | null = null,
) {
  const fileHash = createHash("sha256").update(bytes).digest("hex");

  onProgress?.("parse");
  const parsed = await parseSheetsBytes(bytes, filename, userId);
  onProgress?.("save");
  const document = await createDocumentWithBlocks({
    title: parsed.title ?? filename,
    sourceUrl: opts.sourceUrl,
    fileHash,
    fileData: bytes,
    blocks: parsed.blocks,
    format: "sheets",
    columnWidth: SHEETS_COLUMN_WIDTH,
  });
  return { document, deduped: false };
}

// The file name a PDF link carries, for the document title fallback.
function filenameOfUrl(url: string): string {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "");
    return last || "document.pdf";
  } catch {
    return "document.pdf";
  }
}

// URL path. Every add fetches and parses the page into a new document, the
// same address added again too (a stored document upgrades only by Re-parse
// document). With split, one long page saves as multiple documents:
// `document` is the first part, `extra` the rest.
export async function ingestUrl(
  url: string,
  onProgress?: OnIngestProgress,
  opts: IngestOptions = {},
  userId: string | null = null,
): Promise<{ document: Document; extra?: Document[]; deduped: boolean }> {
  // A link to a PDF file adds the PDF itself: same parse, same judgment, same
  // stored bytes as an upload, with the link kept as its source.
  const fetched = await fetchPage(url, onProgress);
  if (fetched.kind === "pdf") {
    const { document, deduped } = await ingestPdf(
      fetched.bytes,
      filenameOfUrl(url),
      onProgress,
      { ...opts, sourceUrl: url },
      userId,
    );
    return { document, deduped };
  }
  return ingestFetchedHtml(fetched, url, onProgress, opts, userId, { rendered: false, source: true });
}

// A page that never had an address to fetch: the article the reader pasted
// as rich text. Relative links resolve against it; no document keeps it.
export const PASTED_PAGE_URL = "https://pasted.invalid/";

/** A page as the reader's browser saw it (SPEC.md §15): the bookmarklet
    sends the page's HTML from the browser, where the reader is signed in to
    the site, or the reader pasted the article as rich text. The page parses
    as a fetched page does, with no fetch and no browser render — the
    browser rendered it. With the page's address, the document keeps it as
    its source; without one, the document has no source. */
export async function ingestSentPage(
  page: { html: string; url: string | null },
  onProgress?: OnIngestProgress,
  opts: IngestOptions = {},
  userId: string | null = null,
): Promise<{ document: Document; extra?: Document[]; deduped: boolean }> {
  const fetched: FetchedPage = { kind: "html", html: page.html };
  return ingestFetchedHtml(fetched, page.url ?? PASTED_PAGE_URL, onProgress, opts, userId, {
    rendered: true,
    source: page.url !== null,
  });
}

/** The article the reader pasted as words (SPEC.md §15): the tidy pass
    (lib/parse/tidy-paste.ts) writes it as Markdown, and it adds as a
    Markdown file does — an import, pageless — with the page's address as
    its source when the reader gave one. */
export async function ingestPastedText(
  paste: { text: string; url: string | null; title: string | null },
  onProgress?: OnIngestProgress,
  opts: IngestOptions = {},
  userId: string | null = null,
): Promise<{ document: Document; deduped: boolean }> {
  const t = await serverT();
  onProgress?.("extract", t("api.tidyingPaste"));
  const { markdown } = await tidyPastedArticle(paste.text, {
    title: paste.title,
    signal: modelPassSignal(opts.deadline),
    userId,
  });
  const bytes = new TextEncoder().encode(markdown) as Uint8Array<ArrayBuffer>;
  const name = (paste.title?.trim() || (paste.url ? hostOf(paste.url) : "") || t("api.pastedArticle")).slice(0, 120);
  return ingestMarkdown(bytes, `${name}.md`, onProgress, { ...opts, sourceUrl: paste.url ?? undefined }, userId);
}

// The tail every HTML page takes, fetched or sent: the browser render where
// one is needed and the page is not rendered yet, the parse, the wall check,
// the model passes, the save. source: the document keeps the address.
async function ingestFetchedHtml(
  fetched: FetchedPage & { kind: "html" },
  url: string,
  onProgress: OnIngestProgress | undefined,
  opts: IngestOptions,
  userId: string | null,
  how: { rendered: boolean; source: boolean },
): Promise<{ document: Document; extra?: Document[]; deduped: boolean }> {
  // A page whose figures its scripts draw renders in a browser first, where
  // one is configured (lib/parse/render-page.ts); an animated chart's loop
  // is stored as an image of the document.
  const { page, render } = how.rendered
    ? { page: fetched, render: null }
    : await renderIfNeeded(fetched, url, onProgress, { store: { userId } });
  const pageHtml = page.kind === "html" ? page.html : fetched.html;
  const sourceUrl = how.source ? url : undefined;
  onProgress?.("extract");
  const parsed = await parseHtmlContent(pageHtml, url, onProgress);
  // A wall is not the article (lib/parse/page-kind.ts): the add stops here
  // with the reason, before any model pass reads the wall's words.
  const wall = await wallOf(parsed.title ?? url, parsed.blocks);
  if (wall) throw new FetchPageError("wall", hostOf(url), null);
  const { blocks, references, font: laidFont, check } = await refineUrlBlocks(parsed, onProgress, {
    deadline: opts.deadline,
    pageHtml,
    url,
  });
  // The page's font comes from the parse, else from the layout pass.
  const font = parsed.font ?? laidFont;
  const columnWidth = parsed.columnWidth;
  const title = parsed.title ?? (how.source ? url : (await serverT())("api.pastedArticle"));
  const detail = (blockDocument: BlockDocumentReason | null) =>
    saveDetail(blocks, {
      scriptedFigures: unrenderedScripts(fetched),
      render,
      media: parsed.mediaCheck,
      check,
      title,
      blockDocument,
    });
  // A web page is an import while the switch is on: pageless, no page numbers.
  const imports = await importPageEditorOn();

  if (opts.split) {
    const chars = blocks.reduce((n, b) => n + b.text.length, 0);
    const parts = splitBlocks(title, blocks, splitPartCount(chars));
    if (parts.length > 1) {
      // Each part is an import of its own, pageless; the part's title names
      // it, so no Title opens its text.
      const converted = parts.map((part) =>
        imports
          ? convertImport({ kind: "url", title: part.title, titleFromOriginal: false, blocks: part.blocks })
          : null,
      );
      onProgress?.("save", await detail(converted.includes("size") ? "size" : null));
      const documents = [];
      for (let i = 0; i < parts.length; i++) {
        const data = {
          title: parts[i].title,
          sourceUrl: sourceUrl ? `${sourceUrl}${SPLIT_URL_MARKER}${i + 1}` : undefined,
          references: referencesForPart(parts[i].blocks, references),
          font,
          columnWidth,
          render,
        };
        const part = converted[i];
        documents.push(
          part && part !== "size"
            ? await createImportedDocument({ ...data, converted: part, userId })
            : await createDocumentWithBlocks({ ...data, blocks: parts[i].blocks }),
        );
      }
      return { document: documents[0], extra: documents.slice(1), deduped: false };
    }
  }

  const converted = imports
    ? convertImport({ kind: "url", title, titleFromOriginal: Boolean(parsed.title), blocks })
    : null;
  onProgress?.("save", await detail(converted === "size" ? "size" : null));
  const data = { title, sourceUrl, references, font, columnWidth, render };
  const document =
    converted && converted !== "size"
      ? await createImportedDocument({ ...data, converted, userId })
      : await createDocumentWithBlocks({ ...data, blocks });
  return { document, deduped: false };
}

export type ReparseOptions = {
  // Flips a PDF between the two shapes (SPEC.md §16).
  as?: "article" | "handwritten";
  // The model passes' time budget (modelPassDeadline); absent: no budget.
  deadline?: number;
  // The account the captured images, an import's rows, and its history
  // entry are recorded under.
  userId?: string | null;
  // The reader said yes to replacing an import's edits: the document menu
  // asks first (SPEC.md §29).
  replaceEdits?: boolean;
};

// Re-parse from stored bytes or source URL. Block ids change; every anchor moves through the parse map (SPEC.md §5, Through a re-parse).
// A re-parse never changes Document.font: the reader may have picked one.
// It does set Document.columnWidth: the page's width is the page's fact.
// The images the last parse captured go; the new parse's take their place —
// except those a figure object's media holds, which the versions point at.
// Video documents never re-parse: their blocks are the player and the transcript (SPEC.md §11).
// `as` flips a PDF between the two shapes (SPEC.md §16) — the escape hatch when
// Import PDF judged it wrong: "article" parses the stored bytes to text blocks;
// "handwritten" rebuilds the PAGE blocks (the caller starts conversion).
// Without `as`, a document keeps its shape.
// An import (SPEC.md §29) re-parses into rich text: a new row that is one
// old row read again keeps that row's id, and every anchor moves through
// the parse map (lib/reparse/map.ts; SPEC.md §5); the text it replaces stays as the
// version "Before re-parse", the new text as "Imported"; one history entry,
// no row history. An import edited since it was imported re-parses only with
// the reader's yes (replaceEdits), else ImportEditedError — the silent runs
// stop there. A switch to handwritten pages keeps the version and leaves the
// page editor; handwritten pages switched to computer text become an import
// while the switch is on.
export async function reparseDocument(
  documentId: string,
  onProgress?: OnIngestProgress,
  opts: ReparseOptions = {},
) {
  const { as, deadline, userId = null, replaceEdits = false } = opts;
  const document = await db.document.findUnique({
    where: { id: documentId },
    include: { video: { select: { id: true } } },
    // The re-parse reads the stored file (lib/db.ts omits it by default).
    omit: { fileData: false },
  });
  if (!document) return null;
  if (document.video) throw new Error("Video documents do not re-parse");
  // A split part holds one slice of its page; a re-parse would paste the whole
  // page over it (SPEC.md §15).
  if (document.sourceUrl?.includes(SPLIT_URL_MARKER)) {
    throw new Error("Split documents do not re-parse");
  }
  // An import's edits go only with the reader's yes (SPEC.md §29).
  if (importEdited(document) && !replaceEdits) throw new ImportEditedError();
  const wasImport = document.richText !== null;
  // The revision the re-parse replaces: a save after it is an edit the
  // reader never saw, and stops the write. With the reader's yes, the
  // version "Before re-parse" keeps whatever stands at the write.
  const baseRev = replaceEdits ? null : document.richTextRev;
  const t = await serverT();
  // A PDF's chosen pages (SPEC.md §15): the re-parse reads the same pages.
  const pdfPages = storedPdfPages(document);

  // A slides or sheets document (SPEC.md §27) parses its stored file with
  // its own parser; the slides' stored pictures carry over by slide number.
  if (document.format === "slides" || document.format === "sheets") {
    if (!document.fileData) throw new Error("Document has no stored file");
    onProgress?.("parse");
    const bytes = new Uint8Array(document.fileData);
    const pictures = document.format === "slides" ? await slidePicturesByPage(documentId) : new Map();
    const parsed =
      document.format === "slides"
        ? await parseSlides(bytes, document.title, { storeImage: slideImageStore(userId), picture: pictures.size > 0 })
        : await parseSheetsBytes(bytes, document.title, userId, await storedGrid(documentId));
    onProgress?.("save", await saveDetail(parsed.blocks));
    // The stored contents carry onto the new blocks by their text
    // (lib/contents.ts): the old blocks are read before they go.
    const oldBlocks = await db.block.findMany({
      where: { documentId },
      orderBy: { order: "asc" },
      select: { id: true, type: true, text: true },
    });
    await db.$transaction(async (tx) => {
      await tx.block.deleteMany({ where: { documentId } });
      await tx.imageAsset.deleteMany({ where: { documentId } });
      await tx.block.createMany({
        data: parsed.blocks.map((b, i) => ({
          documentId,
          order: i,
          type: b.type,
          text: b.text,
          html: b.html,
          page: b.page,
        })),
      });
      await claimCapturedImages(tx, documentId, parsed.blocks);
      const newBlocks = await tx.block.findMany({
        where: { documentId },
        orderBy: { order: "asc" },
        select: { id: true, type: true, text: true },
      });
      // Every anchor moves to its new row now (lib/reparse/apply.ts).
      await moveAnchors(tx, documentId, oldBlocks, newBlocks);
      const carried = carryContents(document.contents, oldBlocks, newBlocks);
      await tx.document.update({
        where: { id: documentId },
        data: {
          parserVersion: PARSER_VERSION,
          columnWidth: document.format === "slides" ? SLIDES_COLUMN_WIDTH : SHEETS_COLUMN_WIDTH,
          contents: carried.length > 0 ? carried : Prisma.DbNull,
          skeleton: Prisma.DbNull,
          skeletonStartedAt: null,
        },
      });
    });
    await restoreSlidePictures(documentId, pictures);
    return db.document.findUnique({ where: { id: documentId } });
  }

  const target = as ?? (document.handwritten ? "handwritten" : "article");
  if (target === "handwritten") {
    if (!document.fileData) throw new Error("Document has no stored file");
    if (!isPdfBytes(new Uint8Array(document.fileData))) throw new Error("Only a PDF has pages");
    onProgress?.("save");
    const pages = documentPages(pdfPages, pdfPages?.count ?? (await pdfPageCount(new Uint8Array(document.fileData))));
    await db.$transaction(async (tx) => {
      // An import leaves the page editor: its words stay as a version.
      if (wasImport) await keepTextBeforeReparse(tx, documentId, baseRev, t("api.reparseVersionName"));
      await tx.block.deleteMany({ where: { documentId } });
      await tx.block.createMany({ data: pageBlockRows(documentId, pages) });
      await tx.document.update({
        where: { id: documentId },
        data: {
          handwritten: true,
          parserVersion: PARSER_VERSION,
          conversionStatus: "NONE",
          conversionError: null,
          conversionStartedAt: null,
          ...(wasImport ? LEAVE_PAGE_EDITOR : {}),
        },
      });
      if (wasImport) await recordReparse(tx, documentId, userId);
    });
    await storePageSizesQuietly(documentId, new Uint8Array(document.fileData));
    return db.document.findUnique({ where: { id: documentId } });
  }

  let blocks: ParsedBlock[];
  let references: DocumentReference[] | undefined;
  let columnWidth: number | undefined;
  let scriptedFigures = false;
  let render: RenderReport | null = null;
  let mediaCheck: MediaCheck | undefined;
  let check: VisionCheckReport | null = null;
  // What an import needs besides the blocks: the kind of original, its own
  // title, and a PDF's page size and page labels.
  let kind: ImportKind;
  let originalTitle: string | null;
  let pageSize: ParsedDocument["pageSize"];
  let pageLabels: ParsedDocument["pageLabels"];
  let look: PageLook = {};
  if (document.fileData) {
    onProgress?.("parse");
    const bytes = new Uint8Array(document.fileData);
    if (isPdfBytes(bytes)) {
      const parsed = await parsePdf(bytes, { pages: pdfPages ? rangePages(pdfPages.ranges) : undefined });
      blocks = parsed.blocks;
      // A text layer with next to no text — a scan, or handwritten pages
      // switched to computer text — reads off the page images instead
      // (SPEC.md §16). A read that fails stops the re-parse with its reason:
      // the document stays as it was.
      const pages = documentPages(pdfPages, pdfPages?.count ?? (await pdfPageCount(bytes)));
      if (textLayerEmpty(parsed.blocks, pages.length)) {
        const read = await readScan(bytes, pages, { userId, deadline, onProgress });
        if (!read.ok) throw new Error(read.error);
        blocks = read.blocks;
      }
      kind = "pdf";
      originalTitle = parsed.title;
      pageSize = parsed.pageSize;
      pageLabels = parsed.pageLabels;
      look = pageLook(parsed);
    } else if (sniffOfficeFile(bytes) === "docx") {
      // A Word file: the same parse as on the add (lib/parse/docx.ts).
      const parsed = await parseDocx(bytes, document.title, { storeImage: slideImageStore(userId) });
      blocks = parsed.blocks;
      kind = "docx";
      originalTitle = parsed.titleFromFile ? null : parsed.title;
      look = pageLook(parsed);
    } else {
      // A Markdown file: the same walk as on the add (lib/parse/markdown-document.ts).
      const parsed = await parseMarkdownDocument(markdownFileText(bytes), document.title);
      blocks = parsed.blocks;
      references = parsed.references;
      mediaCheck = parsed.mediaCheck;
      kind = "markdown";
      // A title the file's words do not give (the file name) opens no Title.
      originalTitle = parsed.titleFromFile ? null : parsed.title;
    }
  } else if (document.sourceUrl) {
    const url = document.sourceUrl;
    const fetched = await fetchPage(url, onProgress);
    scriptedFigures = unrenderedScripts(fetched);
    // A page whose figures its scripts draw renders in a browser first, where
    // one is configured (lib/parse/render-page.ts); an animated chart's loop
    // is stored as an image of the document.
    const rendered = await renderIfNeeded(fetched, url, onProgress, { store: { userId } });
    const page = rendered.page;
    render = rendered.render;
    onProgress?.("extract");
    const parsed = await parseFetchedPage(page, url, onProgress);
    const refined = await refineUrlBlocks(parsed, onProgress, {
      deadline,
      pageHtml: page.kind === "html" ? page.html : null,
      url,
    });
    references = refined.references;
    blocks = refined.blocks;
    check = refined.check;
    columnWidth = parsed.columnWidth;
    mediaCheck = parsed.mediaCheck;
    kind = "url";
    originalTitle = parsed.title;
  } else {
    throw new Error("Document has no stored file and no source URL");
  }

  // An import re-parses as an import; handwritten pages switched to computer
  // text become one while the switch is on. Past the size guard, a block
  // document.
  const converted =
    wasImport || (document.handwritten && (await importPageEditorOn()))
      ? convertImport({
          kind,
          title: originalTitle ?? document.title,
          titleFromOriginal: Boolean(originalTitle),
          blocks,
          pageSize,
          firstPage: pdfPages?.ranges[0][0],
          ...look,
        })
      : null;
  // The figure check rides with the save stage, as on an add: the document
  // bar reports a caption left without its figure.
  onProgress?.(
    "save",
    await saveDetail(blocks, {
      scriptedFigures,
      render,
      media: mediaCheck,
      check,
      blockDocument: converted === "size" ? "size" : null,
    }),
  );
  if (converted && converted !== "size") {
    await reparseImport(document, converted, { baseRev, pageLabels, references, columnWidth, render, userId, t });
    return db.document.findUnique({ where: { id: documentId } });
  }

  const rows = resolveContentsLinks(blocks);
  // The stored contents carry onto the new blocks by their text
  // (lib/contents.ts): the old blocks are read before they go.
  const oldBlocks = await db.block.findMany({
    where: { documentId },
    orderBy: { order: "asc" },
    select: { id: true, type: true, text: true, page: true, region: true },
  });
  await db.$transaction(
    async (tx) => {
      // An import past the size guard leaves the page editor: its words stay
      // as a version.
      if (wasImport) await keepTextBeforeReparse(tx, documentId, baseRev, t("api.reparseVersionName"));
      await tx.block.deleteMany({ where: { documentId } });
      // The images a figure object's media holds stay: the versions point at them.
      const held = capturedImageIds(await tx.figureMedia.findMany({ where: { documentId }, select: { html: true } }));
      await tx.imageAsset.deleteMany({ where: { documentId, ...(held.length > 0 ? { id: { notIn: held } } : {}) } });
      await tx.block.createMany({
        data: rows.map((b, i) => ({
          documentId,
          order: i,
          type: b.type,
          text: b.text,
          html: b.html,
          page: b.page,
          region: b.region,
          citations: b.citations,
          styles: b.styles,
          links: b.links,
        })),
      });
      await claimCapturedImages(tx, documentId, rows);
      const newBlocks = await tx.block.findMany({
        where: { documentId },
        orderBy: { order: "asc" },
        select: { id: true, type: true, text: true, page: true, region: true },
      });
      // Every anchor moves to its new row now (lib/reparse/apply.ts). A
      // document that was an import, or handwritten pages, had other rows:
      // its anchors find their words by quote on the next open.
      if (!wasImport && !document.handwritten) await moveAnchors(tx, documentId, oldBlocks, newBlocks);
      // The blocks are new, so the contents' and the skeleton's block ids are
      // stale: the contents carry onto the new blocks by their text (SPEC.md
      // §26) — cleared only when too few parts carry, so the next open of
      // Contents builds them again — and the skeleton builds again after the
      // response (§22).
      const carried = carryContents(document.contents, oldBlocks, newBlocks);
      await tx.document.update({
        where: { id: documentId },
        data: {
          parserVersion: PARSER_VERSION,
          references,
          columnWidth: columnWidth ?? null,
          ...renderColumns(render),
          handwritten: false,
          conversionStatus: "NONE",
          conversionError: null,
          conversionStartedAt: null,
          contents: carried.length > 0 ? carried : Prisma.DbNull,
          skeleton: Prisma.DbNull,
          skeletonStartedAt: null,
          ...(wasImport ? LEAVE_PAGE_EDITOR : {}),
        },
      });
      if (wasImport) await recordReparse(tx, documentId, userId);
    },
    { timeout: IMPORT_TX_MS, maxWait: 15_000 },
  );
  return db.document.findUnique({ where: { id: documentId } });
}

// ── Re-parse of an import (SPEC.md §29) ─────────────────────────────────────

/** What leaving the page editor clears: the rich text (a version keeps its
    words), the page setup, and the import revision. */
const LEAVE_PAGE_EDITOR = {
  richText: Prisma.DbNull,
  pageSetup: Prisma.DbNull,
  importRev: null,
} satisfies Prisma.DocumentUpdateInput;

/** Before a re-parse replaces an import's rich text: its words kept as a
    version under the document's lock, and the revision still the one the
    re-parse started from (null: the reader said yes to replacing edits). */
async function keepTextBeforeReparse(
  tx: Prisma.TransactionClient,
  documentId: string,
  baseRev: number | null,
  name: string,
) {
  await keepNamedVersion(tx, documentId, name);
  if (baseRev === null) return;
  const row = await tx.document.findUnique({ where: { id: documentId }, select: { richTextRev: true } });
  if (row?.richTextRev !== baseRev) throw new ImportEditedError();
}

/** A re-parse of an import is one entry in the history (SPEC.md §12), never
    one row per paragraph. */
async function recordReparse(tx: Prisma.TransactionClient, documentId: string, userId: string | null) {
  await tx.blockEdit.create({ data: { documentId, blockId: null, kind: "REPARSE", userId } });
}

// The shared start and end of the two row lists match without the table
// below; past this many cells between them, a forward match within a window.
const MATCH_MAX_CELLS = 4_000_000;
const MATCH_WINDOW = 64;

type RowKey = { id: string; type: string; text: string };

/** The ids a re-parse's rows carry over (SPEC.md §29): a new row takes the id
    of an old row with the same type and words, in order — the longest run of
    rows the two lists share. A figure never keeps its id: its image route's
    answer is cached under the id. New id → old id. */
export function carriedIds(oldRows: RowKey[], newRows: RowKey[]): Map<string, string> {
  const ids = new Map<string, number>();
  const keyOf = (row: RowKey) => {
    const key = `${row.type}\u0000${row.text}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    return id;
  };
  const a = oldRows.filter((r) => r.type !== "FIGURE");
  const b = newRows.filter((r) => r.type !== "FIGURE");
  const ak = a.map(keyOf);
  const bk = b.map(keyOf);
  const out = new Map<string, string>();
  let head = 0;
  while (head < a.length && head < b.length && ak[head] === bk[head]) {
    out.set(b[head].id, a[head].id);
    head++;
  }
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && ak[a.length - 1 - tail] === bk[b.length - 1 - tail]) {
    out.set(b[b.length - 1 - tail].id, a[a.length - 1 - tail].id);
    tail++;
  }
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  if (n === 0 || m === 0) return out;
  if (n * m > MATCH_MAX_CELLS) {
    let from = head;
    for (let j = head; j < head + m; j++) {
      for (let i = from; i < Math.min(head + n, from + MATCH_WINDOW); i++) {
        if (ak[i] === bk[j]) {
          out.set(b[j].id, a[i].id);
          from = i + 1;
          break;
        }
      }
    }
    return out;
  }
  // The longest common subsequence of the middles, filled from the end.
  const width = m + 1;
  const len = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      len[i * width + j] =
        ak[head + i] === bk[head + j]
          ? len[(i + 1) * width + j + 1] + 1
          : Math.max(len[(i + 1) * width + j], len[i * width + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (ak[head + i] === bk[head + j]) {
      out.set(b[head + j].id, a[head + i].id);
      i++;
      j++;
    } else if (len[(i + 1) * width + j] >= len[i * width + j + 1]) i++;
    else j++;
  }
  return out;
}

/** The rich text with the carried ids: each node the map names takes its old
    id, and a link to a heading follows its heading (as a copy relinks). */
function withCarriedIds(doc: RichNode, ids: Map<string, string>): RichNode {
  if (ids.size === 0) return doc;
  const walk = (node: RichNode): RichNode => {
    const out: RichNode = { ...node };
    const id = node.attrs?.blockId;
    const carried = typeof id === "string" ? ids.get(id) : undefined;
    if (carried) out.attrs = { ...node.attrs, blockId: carried };
    if (node.marks) {
      out.marks = node.marks.map((mark) => {
        const target = mark.type === "link" ? /^#heading=(.+)$/.exec(String(mark.attrs?.href ?? ""))?.[1] : undefined;
        const to = target ? ids.get(target) : undefined;
        return to ? { ...mark, attrs: { ...mark.attrs, href: `#heading=${to}` } } : mark;
      });
    }
    if (node.content) out.content = node.content.map(walk);
    return out;
  };
  return walk(doc);
}

/** An import's re-parse, written in one transaction: the text it replaces
    kept as "Before re-parse", the new figure media (the old stay for the
    versions), the rows synced in bulk with the carried ids (every anchor
    moves through the parse map), the new text kept as
    "Imported", and one history entry. */
async function reparseImport(
  document: Document,
  converted: Converted,
  data: {
    baseRev: number | null;
    pageLabels?: string[];
    references?: DocumentReference[];
    columnWidth?: number;
    render: RenderReport | null;
    userId: string | null;
    t: TFunc;
  },
) {
  const documentId = document.id;
  const wasImport = document.richText !== null;
  // The old rows, read before they change: the ids the new rows carry over,
  // and the contents.
  const oldRows = await db.block.findMany({
    where: { documentId },
    orderBy: { order: "asc" },
    select: { id: true, type: true, text: true, page: true, region: true },
  });
  // The map from the old rows to the new (lib/reparse/map.ts): a new row
  // that is one old row read again takes its id, and every anchor moves
  // through the map in the save.
  const parsed = mapBlocks(oldRows, deriveBlocks(converted.richText));
  const carried = carriedRowIds(parsed);
  const map = withCarried(parsed, carried);
  const richText = withCarriedIds(converted.richText, carried);
  await db.$transaction(
    async (tx) => {
      if (wasImport) await keepTextBeforeReparse(tx, documentId, data.baseRev, data.t("api.reparseVersionName"));
      await createFigureMedia(tx, documentId, converted.figures);
      const synced = await syncRichText({
        tx,
        documentId,
        userId: data.userId,
        baseRev: data.baseRev,
        richText,
        bulk: true,
        reparse: map,
      });
      if (!synced.ok) {
        if (synced.reason === "rev") throw new ImportEditedError();
        throw new Error(`The re-parse could not be saved (${synced.reason})`);
      }
      await keepNamedVersion(tx, documentId, data.t("api.reparsedVersionName"));
      const newRows = await tx.block.findMany({
        where: { documentId },
        orderBy: { order: "asc" },
        select: { id: true, text: true },
      });
      await followRows(tx, documentId, map);
      const contents = carryContents(document.contents, oldRows, newRows);
      await tx.document.update({
        where: { id: documentId },
        data: {
          parserVersion: PARSER_VERSION,
          references: data.references,
          columnWidth: data.columnWidth ?? null,
          ...renderColumns(data.render),
          handwritten: false,
          conversionStatus: "NONE",
          conversionError: null,
          conversionStartedAt: null,
          pageLabels: data.pageLabels ?? Prisma.DbNull,
          // A page setup the reader chose stays; pages switched to computer
          // text take the converter's.
          ...(wasImport ? {} : { pageSetup: converted.pageSetup as unknown as Prisma.InputJsonValue }),
          contents: contents.length > 0 ? contents : Prisma.DbNull,
          skeleton: Prisma.DbNull,
          skeletonStartedAt: null,
        },
      });
      if (wasImport) await recordReparse(tx, documentId, data.userId);
      await claimCapturedImages(tx, documentId, converted.figures);
    },
    { timeout: IMPORT_TX_MS, maxWait: 15_000 },
  );
}
