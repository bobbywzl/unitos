import { db } from "@/lib/db";
import { cropPageRegion, renderPdfPage } from "@/lib/handwritten/pages";
import { publicFetch } from "@/lib/public-url";
import { parseRegion, type Region } from "@/lib/video/types";

// Figure content for model calls, shared by every route that anchors on a
// FIGURE block (SPEC.md §4: one pipeline, never per-feature forks).
// An image figure attaches its image bytes; an SVG chart attaches its source;
// a PDF figure attaches its stored page rendered to PNG; a video figure
// carries only its caption. The image is fetched here, not by the model SDK:
// a fetch that fails (hotlink guard, timeout, wrong type) degrades to caption
// and context instead of failing the whole request.

export type FigureContent = {
  kind: "image" | "svg" | "video" | "figure";
  caption: string;
  svgSource?: string;
  imageUrl?: string;
};

export type FigureImage = { bytes: Uint8Array; mediaType: string };

/** The figure's visual, and whether it is the whole PDF page it sits on. */
export type FigureVisual = { image: FigureImage; page: boolean };

// An SVG chart's source goes whole to Claude Opus 5.5 (SVG_CHART_MODEL):
// 200,000 characters is about 60,000 tokens, well inside its window.
const SVG_SOURCE_MAX = 200_000;
const IMAGE_MAX_BYTES = 4_500_000; // the API caps an image at 5 MB
const IMAGE_MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/** What a FIGURE block holds for the model. Null for any other block type. */
export function figureContent(
  block: { type: string; html: string | null; text: string } | null,
): FigureContent | null {
  if (!block || block.type !== "FIGURE") return null;
  const html = block.html ?? "";
  const imgSrc = html.match(/<img[^>]*\ssrc="([^"]+)"/i)?.[1]?.replace(/&amp;/g, "&");
  const svgStart = html.indexOf("<svg");
  const svgSource = !imgSrc && svgStart >= 0 ? html.slice(svgStart, svgStart + SVG_SOURCE_MAX) : undefined;
  return {
    kind: imgSrc ? "image" : svgSource ? "svg" : /<video/i.test(html) ? "video" : "figure",
    caption: block.text,
    svgSource,
    // http(s), data:image, or relative — fetchFigureImage validates and resolves.
    imageUrl: imgSrc || undefined,
  };
}

/** The figure's complete visual for the model, wherever it lives: the <img>
    (fetched, decoded from a data: URI, or resolved relative to the page), or —
    a PDF figure — the stored page rendered to PNG. Null when neither exists
    or nothing could be produced. */
export async function figureVisual(
  figure: FigureContent,
  block: { page: number | null; region?: unknown },
  documentId: string,
  pageUrl?: string | null,
): Promise<FigureVisual | null> {
  if (figure.imageUrl) {
    const image = await fetchFigureImage(figure.imageUrl, pageUrl);
    if (image) return { image, page: false };
  }
  if (block.page !== null && figure.kind !== "video") {
    const region = parseRegion(block.region);
    const image = await renderFigurePage(documentId, block.page, region);
    if (image) return { image, page: region === null };
  }
  return null;
}

/** Fetch or decode a figure's image for the model. Null on any failure — the
    caption and the document still carry the request. */
export async function fetchFigureImage(
  imageUrl: string,
  pageUrl?: string | null,
): Promise<FigureImage | null> {
  // Inline image: decode, never fetch.
  if (imageUrl.startsWith("data:")) {
    const match = imageUrl.match(/^data:([a-z/+.-]+);base64,(.+)$/i);
    if (!match) return null;
    const mediaType = match[1].toLowerCase();
    if (!IMAGE_MEDIA_TYPES.has(mediaType)) return null;
    try {
      const bytes = new Uint8Array(Buffer.from(match[2], "base64"));
      if (bytes.length === 0 || bytes.length > IMAGE_MAX_BYTES) return null;
      return { bytes, mediaType };
    } catch {
      return null;
    }
  }
  // The reader's own image (a captured chart animation, lib/parse/render-page.ts,
  // or a dropped image): read from the store, never fetched.
  const own = /^\/api\/images\/([A-Za-z0-9_-]+)$/.exec(imageUrl);
  if (own) {
    const image = await db.imageAsset.findUnique({ where: { id: own[1] }, select: { data: true, mimeType: true } });
    if (!image || !IMAGE_MEDIA_TYPES.has(image.mimeType) || image.data.length === 0 || image.data.length > IMAGE_MAX_BYTES) return null;
    return { bytes: new Uint8Array(image.data), mediaType: image.mimeType };
  }
  // A relative src (parsed before URLs were absolutized) resolves against the
  // document's page.
  let resolved: string;
  try {
    resolved = new URL(imageUrl, pageUrl ?? undefined).toString();
  } catch {
    return null;
  }
  if (!/^https?:\/\//.test(resolved)) return null;
  try {
    // The address comes from the page: public addresses only.
    const res = await publicFetch(resolved, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Unitos/1.0)",
        Accept: "image/png,image/jpeg,image/webp,image/gif,image/*;q=0.8",
        ...(pageUrl ? { Referer: pageUrl } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const mediaType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!IMAGE_MEDIA_TYPES.has(mediaType)) return null;
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength === 0 || buffer.byteLength > IMAGE_MAX_BYTES) return null;
    return { bytes: new Uint8Array(buffer), mediaType };
  } catch (err) {
    console.warn(`[derive] figure image fetch failed (${imageUrl}):`, err);
    return null;
  }
}

/** A PDF figure's page rendered to PNG from the document's stored bytes,
    cropped to the figure's region when the parse found one — the same render
    /api/documents/[documentId]/figure/[blockId] serves the reader. unpdf
    loads lazily so it stays out of route module graphs (see /api/documents). */
export async function renderFigurePage(
  documentId: string,
  page: number,
  region: Region | null = null,
): Promise<FigureImage | null> {
  try {
    const document = await db.document.findUnique({
      where: { id: documentId },
      select: { fileData: true },
    });
    if (!document?.fileData) return null;
    const rendered = await renderPdfPage(new Uint8Array(document.fileData), page, region ? 2000 : 1200);
    const png = region ? ((await cropPageRegion(rendered, region, { pad: 0.15, scaleUp: false })) ?? rendered) : rendered;
    const bytes = new Uint8Array(png);
    if (bytes.length === 0 || bytes.length > IMAGE_MAX_BYTES) return null;
    return { bytes, mediaType: "image/png" };
  } catch (err) {
    console.warn(`[derive] figure page render failed (${documentId} p${page}):`, err);
    return null;
  }
}

// The figures near a text selection (SPEC.md §7). A reader who selects words
// and asks about "the diagram that follows" selected no figure, so the
// selection alone carries no image and the model answers that it cannot see
// the diagram. A call on a text selection attaches the figures that stand in
// the selected blocks and around them. A PDF's diagram can also be parsed
// into words, with no FIGURE block at all: when the words of the call name a
// visual, the PDF pages the selection stands on are attached.
const NEAR_BEFORE = 3; // blocks before the selection's first block
const NEAR_AFTER = 6; // blocks after its last block
const NEAR_MAX_IMAGES = 4;
const NEAR_MAX_BYTES = 12_000_000;
// Words that name a visual, in the command, the selected words, or the
// selected blocks.
const VISUAL_WORDS =
  /\b(diagrams?|figures?|fig\.|pictures?|images?|charts?|graphs?|plots?|illustrations?|drawings?|schematics?|sketch(es)?|photos?|screenshots?)\b|图|圖|插画|示意|照片|截屏/i;

/** The images of the figures near a selection, and the lines that tell the
    model what each one is. */
export type NearbyFigures = { images: FigureImage[]; lines: string[] };

/** The figures in the selected blocks and around them, nearest first: an
    image figure as its image; a PDF's figure as the whole page it sits on,
    one image per page (an import can cut one diagram into several figures,
    and the page shows it whole). Then, when `words` (the command and the
    conversation) or the selected blocks name a visual, the PDF pages the
    selection stands on. An image that cannot be produced is left out. Null
    when no image is attached. */
export async function nearbyFigures(
  blocks: { id: string; type: string; text: string; page?: number | null }[],
  selectedBlockIds: string[],
  documentId: string,
  pageUrl?: string | null,
  words = "",
): Promise<NearbyFigures | null> {
  const indexes = selectedBlockIds.map((id) => blocks.findIndex((b) => b.id === id)).filter((i) => i >= 0);
  if (indexes.length === 0) return null;
  const first = Math.min(...indexes);
  const last = Math.max(...indexes);
  const distance = (i: number) => (i < first ? first - i : i > last ? i - last : 0);
  const near = blocks
    .map((block, index) => ({ block, index }))
    .filter(({ block, index }) => block.type === "FIGURE" && index >= first - NEAR_BEFORE && index <= last + NEAR_AFTER)
    .sort((a, b) => distance(a.index) - distance(b.index) || a.index - b.index);
  // The PDF pages the selection stands on, and the next page when the
  // selection ends its page: "the following diagram" can open the next one.
  const pages: number[] = [];
  const selectedText = blocks.slice(first, last + 1).map((b) => b.text).join("\n");
  if (VISUAL_WORDS.test(words) || VISUAL_WORDS.test(selectedText)) {
    for (let i = first; i <= last; i++) {
      const page = blocks[i].page;
      if (typeof page === "number" && !pages.includes(page)) pages.push(page);
    }
    const lastPage = blocks[last].page;
    const after = blocks.slice(last + 1, last + 3).find((b) => typeof b.page === "number" && b.page !== lastPage)?.page;
    if (typeof lastPage === "number" && typeof after === "number" && !pages.includes(after)) pages.push(after);
  }
  if (near.length === 0 && pages.length === 0) return null;
  const rows =
    near.length > 0
      ? await db.block.findMany({
          where: { documentId, id: { in: near.map((n) => n.block.id) } },
          select: { id: true, type: true, html: true, text: true, page: true, region: true },
        })
      : [];
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const where = (index: number) => (index < first ? "before the selection" : index > last ? "after the selection" : "in the selection");

  const images: FigureImage[] = [];
  const lines: string[] = [];
  const pageImage = new Map<number, number>(); // PDF page → its image's number
  let bytes = 0;
  const attach = (image: FigureImage | null): boolean => {
    if (!image || images.length >= NEAR_MAX_IMAGES || bytes + image.bytes.length > NEAR_MAX_BYTES) return false;
    images.push(image);
    bytes += image.bytes.length;
    return true;
  };
  for (const { block, index } of near) {
    const row = rowById.get(block.id);
    const figure = figureContent(row ?? null);
    if (!row || !figure || figure.kind === "video") continue;
    const caption = figure.caption.trim() ? ` Its caption: "${figure.caption.trim().slice(0, 300)}".` : "";
    const shown = row.page !== null ? pageImage.get(row.page) : undefined;
    if (shown !== undefined) {
      lines.push(`- The figure in block ${row.id} (${where(index)}) is on the same page, image ${shown}.${caption}`);
      continue;
    }
    if (images.length >= NEAR_MAX_IMAGES) continue;
    // A PDF's figure: the whole page first, then its own image.
    const page = row.page !== null && figure.kind !== "svg" ? await renderFigurePage(documentId, row.page) : null;
    if (!attach(page ?? (figure.imageUrl ? await fetchFigureImage(figure.imageUrl, pageUrl) : null))) continue;
    if (page && row.page !== null) {
      pageImage.set(row.page, images.length);
      lines.push(`- Image ${images.length}: page ${row.page} of the PDF, whole. The figure in block ${row.id} (${where(index)}) is on it.${caption}`);
    } else {
      lines.push(`- Image ${images.length}: the figure in block ${row.id} (${where(index)}).${caption}`);
    }
  }
  const selectionPage = blocks[last].page;
  for (const page of pages) {
    if (pageImage.has(page) || images.length >= NEAR_MAX_IMAGES) continue;
    if (!attach(await renderFigurePage(documentId, page))) continue;
    pageImage.set(page, images.length);
    lines.push(
      `- Image ${images.length}: page ${page} of the PDF, whole. ${typeof selectionPage === "number" && page > selectionPage ? "It is the page after the selection." : "The selected words are on it."}`,
    );
  }
  if (images.length === 0) return null;
  return {
    images,
    lines: [
      "What stands near the selection is attached as images, so you see it:",
      ...lines,
      "Read the images when the command or the selection is about a figure, a diagram, or a picture, and answer from what they show. Never say you cannot see a figure that is in an attached image. On a whole page, find the selected words and read the figure next to them; the page shows a diagram as it is, where the document's blocks may hold only its words.",
    ],
  };
}
