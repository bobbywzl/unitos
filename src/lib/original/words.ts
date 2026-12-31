import { type Region } from "@/lib/video/types";

// The words under a region drawn on a page of a PDF import's Original view
// (SPEC.md §30). The PDF's own text for the page comes as words with their
// place on the page (storedPageWords, lib/handwritten/pages.ts); a word is in
// the region when its middle is. The words are what the model reads as the
// marked words, the source's quote, and what picks the source's row.

/** One word of a PDF page: its text and its box in percent of the page. */
export type PageWord = { text: string; x: number; y: number; width: number; height: number; line: number };

// A quote longer than this says no more about the spot.
export const REGION_QUOTE_MAX = 1200;

// The haze is wider than a line of print, so its edges lie over half of the
// line above and half of the line under the one the reader painted. A word is
// under the haze when its middle is in the haze's middle part.
export const HAZE_CORE = 0.6;

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

function inPolygon(x: number, y: number, points: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The distance from a point to a segment, both in the same units. */
function toSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Whether the point (percent of the page) is in the region. `aspect` is
    the page's height over its width: a haze's width is in percent of the
    page's width, so heights are measured in the same unit. */
export function pointInRegion(x: number, y: number, region: Region, aspect: number): boolean {
  if (region.kind === "ellipse") {
    return ((x - region.cx) / region.rx) ** 2 + ((y - region.cy) / region.ry) ** 2 <= 1;
  }
  if (region.kind === "path") return inPolygon(x, y, region.points);
  const reach = (region.width / 2) * HAZE_CORE;
  for (const stroke of region.strokes) {
    const line = stroke.length === 1 ? [stroke[0], stroke[0]] : stroke;
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1];
      const [bx, by] = line[i];
      if (toSegment(x, y * aspect, ax, ay * aspect, bx, by * aspect) <= reach) return true;
    }
  }
  return false;
}

/** The page's words whose middle is in the region, in the PDF's order. */
export function wordsInRegion(words: PageWord[], region: Region, aspect: number): PageWord[] {
  return words.filter((w) => pointInRegion(w.x + w.width / 2, w.y + w.height / 2, region, aspect));
}

/** Words as one text: a space between two words, none between two CJK
    characters, and a word cut by a hyphen at a line's end joined again. */
export function joinWords(words: PageWord[]): string {
  let out = "";
  let prev: PageWord | null = null;
  for (const word of words) {
    if (!prev) out = word.text;
    else if (prev.line !== word.line && /[A-Za-z]-$/.test(prev.text) && /^[a-z]/.test(word.text)) {
      out = out.slice(0, -1) + word.text;
    } else if (CJK.test(prev.text.slice(-1)) && CJK.test(word.text[0] ?? "")) out += word.text;
    else out += ` ${word.text}`;
    prev = word;
  }
  return out.trim();
}

/** The quote a region's source keeps: the words, cut at a word's end. */
export function regionQuote(text: string): string {
  if (text.length <= REGION_QUOTE_MAX) return text;
  const cut = text.slice(0, REGION_QUOTE_MAX);
  const space = cut.lastIndexOf(" ");
  return `${(space > REGION_QUOTE_MAX * 0.8 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function tokens(text: string): string[] {
  const out: string[] = [];
  for (const run of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (CJK.test(run)) out.push(...run);
    else if (run.length >= 2) out.push(run);
  }
  return out;
}

/** The row that holds the most of the words, among `rows` in the document's
    order; the earlier row on a tie. Null when no row holds a third of them:
    the words are a figure's labels or a formula's, which no row carries. */
export function rowOfWords<T extends { text: string }>(rows: T[], words: string): T | null {
  const want = tokens(words);
  if (want.length === 0) return null;
  let best: T | null = null;
  let bestHits = 0;
  for (const row of rows) {
    const have = new Map<string, number>();
    for (const token of tokens(row.text)) have.set(token, (have.get(token) ?? 0) + 1);
    let hits = 0;
    for (const token of want) {
      const left = have.get(token) ?? 0;
      if (left > 0) {
        hits++;
        have.set(token, left - 1);
      }
    }
    if (hits > bestHits) {
      best = row;
      bestHits = hits;
    }
  }
  return best && bestHits >= Math.max(1, Math.ceil(want.length / 3)) ? best : null;
}
