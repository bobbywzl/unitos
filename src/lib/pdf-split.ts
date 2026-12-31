import { pageRangesLabel, type PageRange } from "@/lib/pdf-pages";

// Split (SPEC.md §15): a long PDF that holds several documents — slides,
// then a memo, then an agreement — adds as several documents, one per
// slice, parsed at the same time. The upload box proposes the cuts and the
// reader decides: Split, other cuts, or one document. The cuts come from
// the PDF's structure alone (the page size, the page numbers, the running
// lines, the look of the body, the PDF's own outline), never from what the
// words are about, and no model reads the PDF for them. A slice is the
// pages of one new document; a cut is the first page of a slice after the
// first.

/** Under this many pages no split is proposed: the PDF reads fine whole. */
export const SPLIT_MIN_PAGES = 20;
/** The most slices one proposal holds; the weakest cuts go first. */
export const SPLIT_MAX_SLICES = 12;
/** The most cuts the reader's own list holds. */
export const SPLIT_MAX_CUTS = 49;

/** What the split reads of one page (lib/split/facts.ts). */
export type PageFacts = {
  width: number;
  height: number;
  /** The letters of the page's text layer. */
  chars: number;
  /** The look most of the page's letters take: "serif|10.5"; "" with no text. */
  look: string;
  /** The words set in the page's top and bottom margins, one entry per run,
      digits written "#": running heads, document ids, page numbers. */
  margins: string[];
  /** The page number the page prints in a margin, when it prints one. */
  number: number | null;
  /** The same for a number in Roman numerals (front matter: "iv" is 4). */
  roman?: number | null;
  /** The page's largest lines of text, the largest first: what a slice is
      called when the outline has no name for it. */
  headlines: string[];
};

/** A top-level entry of the PDF's outline: its title, its page (1-based),
    and how many entries it holds inside it (a book's part holds its
    chapters and their sections; the bookmark of one file among several
    joined holds few or none). */
export type OutlineEntry = { title: string; page: number; inside?: number };

export type SplitSlice = {
  from: number;
  to: number;
  kind: "slides" | "document";
  /** What the ask calls the slice: its name, else its first page's largest
      line; "" when the page has none. */
  title: string;
  /** The name the PDF's outline gives the slice, which becomes its
      document's title; "" when the outline has no entry at its first page. */
  name: string;
};

export type SplitPlan = { pageCount: number; slices: SplitSlice[] };

/** How many pages on each side of a page break say what the body looks
    like there, and how many must keep a page size for it to count. */
const LOOK_WINDOW = 10;
const SIZE_RUN = 3;
const RUN_MIN = 3;
/** A stretch shorter than this that has no name and no page size of its
    own is an exhibit or an appendix of its document, not a document. */
const WEAK_SLICE_MIN = 4;
/** How far from a page break a printed page number still speaks for it. */
const NUMBER_REACH = 10;

/** Two pages of one size: the same way up, each side within a fifth (A4
    and Letter are one size, a slide is another, a scan's pages vary). */
function sameSize(a: PageFacts, b: PageFacts): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) <= Math.max(x, y) * 0.2;
  return near(a.width, b.width) && near(a.height, b.height);
}

function isWide(page: PageFacts): boolean {
  return page.width > page.height * 1.2;
}

/** The look most letters of these pages take; "" when they hold no text. */
function windowLook(pages: PageFacts[]): string {
  const weight = new Map<string, number>();
  for (const page of pages) if (page.look) weight.set(page.look, (weight.get(page.look) ?? 0) + page.chars);
  let best = "";
  let most = 0;
  for (const [look, chars] of weight) if (chars > most) [best, most] = [look, chars];
  return best;
}

/** by: how far apart two sizes of one face are two looks, in points. */
function looksDiffer(a: string, b: string, by = 1): boolean {
  if (a === b) return false;
  if (!a || !b) return true;
  const [familyA, sizeA] = a.split("|");
  const [familyB, sizeB] = b.split("|");
  return familyA !== familyB || Math.abs(Number(sizeA) - Number(sizeB)) >= by;
}

/** The running lines: a margin's words that stand on three pages or more
    in a row (every other page counts: a book's left and right heads), and
    not on most of the PDF (over six pages in ten), which is a watermark or
    the one head of one document. starts: the pages (0-based) where one begins; ends: the pages
    where one stands for the last time. */
function runningLines(pages: PageFacts[]): { starts: Set<number>; ends: Set<number> } {
  const where = new Map<string, number[]>();
  pages.forEach((page, i) => {
    for (const words of new Set(page.margins)) {
      if (words.replace(/[^\p{L}]/gu, "").length < 4) continue;
      where.set(words, [...(where.get(words) ?? []), i]);
    }
  });
  const starts = new Set<number>();
  const ends = new Set<number>();
  for (const at of where.values()) {
    if (at.length > pages.length * 0.6) continue;
    let from = 0;
    for (let k = 1; k <= at.length; k++) {
      if (k < at.length && at[k] - at[k - 1] <= 2) continue;
      if (k - from >= RUN_MIN) {
        starts.add(at[from]);
        ends.add(at[k - 1]);
      }
      from = k;
    }
  }
  return { starts, ends };
}

/** Whether the page size changes at page i (0-based) and stays: the three
    pages before share one size and the three from i share another. One
    wide page in a report, or a cover of its own size, is no change. */
function sizeChanges(pages: PageFacts[], i: number, last: number): boolean {
  const before = pages.slice(Math.max(last, i - SIZE_RUN), i);
  const after = pages.slice(i, i + SIZE_RUN);
  if (before.length < SIZE_RUN || after.length < SIZE_RUN) return false;
  const one = (list: PageFacts[]) => list.every((page) => sameSize(page, list[0]));
  return one(before) && one(after) && !sameSize(before[SIZE_RUN - 1], after[0]);
}

/** Whether the printed page numbers run on across the break before page i:
    the last number before it, within ten pages, and one of the next three
    numbers from it count the pages between them. */
function numbersRunOn(pages: PageFacts[], i: number): boolean {
  return runOn(pages, i, (page) => page.number) || runOn(pages, i, (page) => page.roman ?? null);
}

function runOn(pages: PageFacts[], i: number, numberOf: (page: PageFacts) => number | null): boolean {
  for (let a = i - 1; a >= Math.max(0, i - NUMBER_REACH); a--) {
    const before = numberOf(pages[a]);
    if (before === null) continue;
    let read = 0;
    for (let b = i; b < Math.min(pages.length, i + NUMBER_REACH) && read < 3; b++) {
      const after = numberOf(pages[b]);
      if (after === null) continue;
      if (after - before === b - a) return true;
      read++;
    }
    return false;
  }
  return false;
}

/** Whether the page numbers begin again at page i (0-based): it prints 1,
    or it prints none and the next page prints 2 (a cover); one of the two
    pages after counts on from it; and the pages since the last cut hold
    three pages numbered in a row. Front matter with no numbers, then page
    1, is the start of the numbers, not a new start. */
function numbersRestart(pages: PageFacts[], i: number, last: number): boolean {
  const own = pages[i].number;
  if (!(own === 1 || (own === null && pages[i + 1]?.number === 2))) return false;
  if (![1, 2].some((step) => pages[i + step]?.number === 1 + step)) return false;
  for (let k = last + 2; k < i; k++) {
    const n = pages[k].number;
    if (n !== null && n > 2 && pages[k - 1].number === n - 1 && pages[k - 2].number === n - 2) return true;
  }
  return false;
}

/** The PDF's slices as its structure says. One slice: nothing to split.
    A cut stands where the page size changes and stays. Else, where the
    page numbers do not run on, it stands where two of these meet: the
    page numbers begin again; the body's look changes (never between
    slides, whose look changes slide by slide); a top-level entry of the
    outline begins; a running line begins. In a PDF with no outline it
    also stands where a running line stops and the body's look changes. */
export function splitPlan(pages: PageFacts[], outline: OutlineEntry[] = []): SplitPlan {
  const count = pages.length;
  const whole: SplitPlan = { pageCount: count, slices: count > 0 ? [sliceOf(pages, 1, count, outline)] : [] };
  if (count < SPLIT_MIN_PAGES) return whole;
  const running = runningLines(pages);
  const named = new Set(outline.length >= 2 ? outline.map((entry) => entry.page - 1) : []);
  // A shallow outline names files joined into one PDF: it holds no more
  // entries inside its top-level entries than it has top-level entries.
  const shallow = outline.reduce((n, entry) => n + (entry.inside ?? 0), 0) <= outline.length;
  type Cut = { at: number; score: number; firm: boolean };
  const found: Cut[] = [];
  let last = 0;
  for (let i = 1; i < count; i++) {
    const resized = sizeChanges(pages, i, last);
    if (!resized && numbersRunOn(pages, i)) continue;
    const name = named.has(i);
    // Half a point tells two documents apart at an entry of a shallow
    // outline; a book's front matter is set half a point off its body.
    const look =
      !(isWide(pages[i - 1]) && isWide(pages[i])) &&
      looksDiffer(
        windowLook(pages.slice(Math.max(last, i - LOOK_WINDOW), i)),
        windowLook(pages.slice(i, i + LOOK_WINDOW)),
        name && shallow ? 0.5 : 1,
      );
    const restart = numbersRestart(pages, i, last);
    const runs = running.starts.has(i);
    // One document's running line stops here: on the page before, or the
    // one before that (left and right heads).
    const stops = running.ends.has(i - 1) || running.ends.has(i - 2);
    const sure = resized || (restart && (look || runs || name)) || (name && look);
    // A last page with no running line, set like the pages before it, is
    // still the old document: the cut waits for the next page.
    const before = windowLook(pages.slice(Math.max(last, i - LOOK_WINDOW), i));
    const ended = stops && look && outline.length === 0 && looksDiffer(before, pages[i].look);
    if (!sure && !ended) continue;
    // A cover is the first page of its document: right after a slice of one
    // page, only a new page size or an outline entry cuts again.
    const firm = resized || name;
    if (!firm && last === i - 1 && i > 1) continue;
    found.push({ at: i, score: Number(resized) * 3 + Number(restart) * 2 + Number(name) + Number(look) + Number(runs) + Number(stops), firm });
    last = i;
  }
  const cuts = found.filter(
    (cut, k) => cut.firm || ((found[k + 1]?.at ?? count) - cut.at >= WEAK_SLICE_MIN && cut.at - (found[k - 1]?.at ?? 0) >= WEAK_SLICE_MIN),
  );
  if (cuts.length === 0) return whole;
  const kept = [...cuts]
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .slice(0, SPLIT_MAX_SLICES - 1)
    .map((cut) => cut.at + 1)
    .sort((a, b) => a - b);
  return { pageCount: count, slices: cutSlices(kept, count).map(([from, to]) => sliceOf(pages, from, to, outline)) };
}

function sliceOf(pages: PageFacts[], from: number, to: number, outline: OutlineEntry[]): SplitSlice {
  const own = pages.slice(from - 1, to);
  const wide = own.filter(isWide).length > own.length / 2;
  const chars = own.reduce((n, page) => n + page.chars, 0) / Math.max(1, own.length);
  // A line most pages print large is a watermark, not this slice's name.
  const common = (line: string) => pages.filter((page) => page.headlines.includes(line)).length >= Math.max(2, pages.length / 2);
  const clip = (words: string) => {
    const line = words.replace(/\s+/g, " ").trim();
    return line.length > 80 ? `${line.slice(0, 80)}…` : line;
  };
  const name = clip(outline.find((entry) => entry.page === from)?.title ?? "");
  const title = name || clip(pages[from - 1]?.headlines.find((line) => !common(line)) ?? "");
  return { from, to, kind: wide && chars < 1800 ? "slides" : "document", title, name };
}

/** The slices the cuts make of a PDF of `count` pages: [from, to] each. */
export function cutSlices(cuts: number[], count: number): PageRange[] {
  const starts = [1, ...cuts];
  return starts.map((from, k) => [from, k + 1 < starts.length ? starts[k + 1] - 1 : count]);
}

/** A plan's cuts: the first page of every slice after the first. */
export function planCuts(plan: SplitPlan): number[] {
  return plan.slices.slice(1).map((slice) => slice.from);
}

/** The cuts as the Split at field writes them: "5, 13, 24". */
export function cutsLabel(cuts: number[]): string {
  return cuts.join(", ");
}

/** Why the Split at field's words are no cuts: "format", a part that is no
    page; "past", a page past the PDF's last, or page 1, where nothing is
    cut. */
export type CutsError = "format" | "past";

/** The Split at field's words read: the first page of each new document,
    sorted, once each. An empty field is no cut (one document). count: the
    PDF's page count, null while it is not known. */
export function readCuts(text: string, count: number | null): { cuts: number[] } | { error: CutsError } {
  const parts = text.split(/[\s,，、;；]+/).filter(Boolean);
  const cuts = new Set<number>();
  for (const part of parts) {
    if (!/^\d{1,6}$/.test(part)) return { error: "format" };
    const page = Number(part);
    if (page < 2 || (count !== null && page > count)) return { error: "past" };
    cuts.add(page);
  }
  if (cuts.size > SPLIT_MAX_CUTS) return { error: "format" };
  return { cuts: [...cuts].sort((a, b) => a - b) };
}

/** The pages of each new document: the PDF's pages, or the chosen pages
    alone, cut at the cuts. A slice with no chosen page is left out. */
export function splitRanges(chosen: PageRange[] | null | undefined, cuts: number[], count: number): PageRange[][] {
  const ranges: PageRange[] = chosen && chosen.length > 0 ? chosen : [[1, count]];
  return cutSlices(cuts, count)
    .map(([from, to]) =>
      ranges.flatMap(([a, b]): PageRange[] => (Math.max(a, from) <= Math.min(b, to) ? [[Math.max(a, from), Math.min(b, to)]] : [])),
    )
    .filter((slice) => slice.length > 0);
}

/** A slice's file name: the PDF's name with the slice's pages, so a
    document titled by its file name says which pages it holds. */
export function sliceFilename(filename: string, ranges: PageRange[]): string {
  return `${filename.replace(/\.pdf$/i, "")} (p. ${pageRangesLabel(ranges)}).pdf`;
}
