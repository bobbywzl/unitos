import {
  STITCH_LINKS_AI_ENDS,
  STITCH_LINKS_MAX,
  STITCH_LINKS_PER_PAIR,
  STITCH_LINKS_PER_PART,
  STITCH_LINKS_PER_PASSAGE,
} from "@/lib/graph/stitch-limits";

// Which of the links the answer pass proposed are stored (SPEC.md §22). No
// database and no model: the route and the link loop (scripts/eval/links)
// run the same code. The model lists its links strongest first, so a link
// is taken or left against the links taken before it.

export type Passage = {
  blockId: string;
  documentId: string;
  startOffset: number;
  endOffset: number;
  quotedText: string;
};
export type LinkEnds = { from: Passage; to: Passage };

/** An annotation or a note at an end of a link. written: the reader wrote
    it; false for a tool's output (an explanation, an analysis). */
export type NoteAtEnd = { id: string; written: boolean };

/** One proposed link. A passage is null at an end that is an annotation or
    a note quoting no words. */
export type LinkOffer = {
  from: Passage | null;
  to: Passage | null;
  fromDocumentId: string;
  toDocumentId: string;
  fromNote?: NoteAtEnd | null;
  toNote?: NoteAtEnd | null;
};

/** Why a proposed link is left out. copy: the two passages hold the same
    words. held: the project holds a link between the same two blocks.
    overlap: its two passages overlap a taken link's. passage, part, pair:
    the block, the part, or the pair of documents has its links. note: the
    annotation or the note has its link to that document. ai: the command
    has its links that end on a tool's output. max: the command has its
    links. */
export type LinkDrop = "copy" | "held" | "overlap" | "passage" | "part" | "pair" | "note" | "ai" | "max";

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Two quotes hold the same text: equal once case, punctuation, and spacing
    are set aside. */
export function sameText(a: string, b: string): boolean {
  const x = plain(a);
  return x !== "" && x === plain(b);
}

// A passage as tokens: a word of letters or digits, or one character of a
// script written without spaces (Chinese, Japanese, Korean).
const TOKEN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{N}]+/gu;
function tokens(text: string): string[] {
  return text.toLowerCase().match(TOKEN) ?? [];
}

/** The tokens in a row two passages share before they read as a copy. */
export const COPY_RUN = 10;
/** The share of the shorter passage's three-token runs found in the other
    passage at which the two read as a copy. */
export const COPY_SHARE = 0.5;

function longestSharedRun(a: string[], b: string[]): number {
  let best = 0;
  let previous = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        row[j] = previous[j - 1] + 1;
        if (row[j] > best) best = row[j];
      }
    }
    previous = row;
  }
  return best;
}

/** One passage is a copy of the other: the same text, COPY_RUN tokens in a
    row shared, or half of the shorter passage's three-token runs found in
    the other. A reader's own paste, a quotation of the other document, and
    a standard sentence two documents both carry are copies; two passages
    that say one thing in different words are not. Passages are cut at
    2,000 tokens for the comparison. */
export function copyOf(a: string, b: string): boolean {
  if (sameText(a, b)) return true;
  const x = tokens(a).slice(0, 2_000);
  const y = tokens(b).slice(0, 2_000);
  const [shorter, longer] = x.length <= y.length ? [x, y] : [y, x];
  if (shorter.length < 4) return false;
  if (longestSharedRun(shorter, longer) >= Math.min(COPY_RUN, shorter.length)) return true;
  const runs = (list: string[]) => {
    const out = new Set<string>();
    for (let i = 0; i + 3 <= list.length; i++) out.add(list.slice(i, i + 3).join(" "));
    return out;
  };
  const inLonger = runs(longer);
  const own = [...runs(shorter)];
  return own.filter((run) => inLonger.has(run)).length >= own.length * COPY_SHARE;
}

type Span = Pick<Passage, "blockId" | "startOffset" | "endOffset">;

/** Two passages overlap: the same block, and more than half of the shorter
    passage lies inside the other. */
export function overlappingPassages(a: Span, b: Span): boolean {
  if (a.blockId !== b.blockId) return false;
  const shared = Math.min(a.endOffset, b.endOffset) - Math.max(a.startOffset, b.startOffset);
  const shorter = Math.min(a.endOffset - a.startOffset, b.endOffset - b.startOffset);
  return shorter > 0 && shared * 2 > shorter;
}

/** Two links overlap: each passage of one overlaps a passage of the other,
    in either direction. */
export function overlappingLinks(a: { from: Span; to: Span }, b: { from: Span; to: Span }): boolean {
  return (
    (overlappingPassages(a.from, b.from) && overlappingPassages(a.to, b.to)) ||
    (overlappingPassages(a.from, b.to) && overlappingPassages(a.to, b.from))
  );
}

/** The part each block sits in, for the spread of a command's links: the
    id of the last heading at or before the block, "start:<first block>"
    before the first heading. A document with fewer than two headings has no
    parts, and none of its blocks is in the map. */
export function partsOfBlocks(documents: { id: string; type: string }[][]): Map<string, string> {
  const partOf = new Map<string, string>();
  for (const blocks of documents) {
    if (blocks.filter((b) => b.type === "HEADING").length < 2) continue;
    let part = `start:${blocks[0].id}`;
    for (const block of blocks) {
      if (block.type === "HEADING") part = block.id;
      partOf.set(block.id, part);
    }
  }
  return partOf;
}

const pairOf = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** The links of one command, taken one at a time in the model's order.
    partOf: partsOfBlocks of the documents read. held: the links the project
    holds between the documents, as their two blocks. documents: how many
    documents were read; with three or more, one pair of documents takes
    STITCH_LINKS_PER_PAIR links, so the links reach across the documents.
    take answers null when the link is taken, else why it is left out. */
export function linkPicker(input: {
  partOf: Map<string, string>;
  held: { fromBlockId: string; toBlockId: string | null }[];
  documents: number;
  max?: number;
}) {
  const max = input.max ?? STITCH_LINKS_MAX;
  const heldPairs = new Set(input.held.flatMap((l) => (l.toBlockId ? [pairOf(l.fromBlockId, l.toBlockId)] : [])));
  const taken: LinkEnds[] = [];
  const perPassage = new Map<string, number>();
  const perPart = new Map<string, number>();
  const perPair = new Map<string, number>();
  const perNote = new Set<string>();
  let total = 0;
  let aiEnds = 0;
  const count = (map: Map<string, number>, key: string) => map.get(key) ?? 0;

  function take(offer: LinkOffer): LinkDrop | null {
    const { from, to, fromDocumentId, toDocumentId } = offer;
    const fromNote = offer.fromNote ?? null;
    const toNote = offer.toNote ?? null;
    if (total >= max) return "max";
    // A link joins two passages by meaning. The same words twice is a copy.
    if (from && to && copyOf(from.quotedText, to.quotedText)) return "copy";
    if (!fromNote && !toNote && from && to && heldPairs.has(pairOf(from.blockId, to.blockId))) return "held";
    // An annotation or a note takes one link to one other document.
    const noteKeys = [
      ...(fromNote ? [`${fromNote.id}|${toDocumentId}`] : []),
      ...(toNote ? [`${toNote.id}|${fromDocumentId}`] : []),
    ];
    if (noteKeys.some((k) => perNote.has(k))) return "note";
    // The reader's own words count for more than a tool's output: few links
    // of a command end on an annotation a tool wrote.
    const ai = [fromNote, toNote].some((n) => n && !n.written);
    if (ai && aiEnds >= STITCH_LINKS_AI_ENDS) return "ai";
    // Every link of a command makes a different point.
    if (from && to && taken.some((k) => overlappingLinks(k, { from, to }))) return "overlap";
    // The passage and part limits count the passages the model chose: an
    // annotation's or a note's own anchor is the reader's choice.
    const chosen = [...(from && !fromNote ? [from.blockId] : []), ...(to && !toNote ? [to.blockId] : [])];
    if (chosen.some((id) => count(perPassage, id) >= STITCH_LINKS_PER_PASSAGE)) return "passage";
    // A pair's links spread over the parts of each document.
    const partKeys = [
      ...(from && !fromNote ? [[input.partOf.get(from.blockId), toDocumentId]] : []),
      ...(to && !toNote ? [[input.partOf.get(to.blockId), fromDocumentId]] : []),
    ].flatMap(([part, other]) => (part ? [`${part}|${other}`] : []));
    if (partKeys.some((k) => count(perPart, k) >= STITCH_LINKS_PER_PART)) return "part";
    const pair = pairOf(fromDocumentId, toDocumentId);
    if (input.documents >= 3 && count(perPair, pair) >= STITCH_LINKS_PER_PAIR) return "pair";

    for (const k of partKeys) perPart.set(k, count(perPart, k) + 1);
    for (const id of chosen) perPassage.set(id, count(perPassage, id) + 1);
    for (const k of noteKeys) perNote.add(k);
    perPair.set(pair, count(perPair, pair) + 1);
    if (ai) aiEnds++;
    if (from && to) {
      if (!fromNote && !toNote) heldPairs.add(pairOf(from.blockId, to.blockId));
      taken.push({ from, to });
    }
    total++;
    return null;
  }

  return { take, taken };
}

/** The fewest characters a quote at a note's end shows. */
const CONTEXT_MIN = 60;
/** The most characters a widened quote takes. */
const CONTEXT_MAX = 400;

/** The span of a block a link shows for a note anchored at start..end: the
    reader's own quote when it is long enough to read alone, else the whole
    sentence around it, else the whole block. A note anchored on one word
    ("experience.") says nothing about what the note is on; the sentence
    does. The note's own anchor is not changed: this is the link's quote. */
export function contextSpan(text: string, start: number, end: number): { start: number; end: number } {
  if (end - start >= CONTEXT_MIN) return { start, end };
  const stops = /[.!?。！？]["”’)\]]*\s+|[。！？]|\n+/g;
  let from = 0;
  let to = text.length;
  for (const m of text.matchAll(stops)) {
    const at = m.index + m[0].length;
    if (at <= start) from = at;
    else if (at >= end && to === text.length) to = at;
  }
  const sentence = { start: from, end: from + text.slice(from, to).trimEnd().length };
  if (sentence.end - sentence.start >= CONTEXT_MIN && sentence.end - sentence.start <= CONTEXT_MAX) return sentence;
  const whole = { start: 0, end: text.trimEnd().length };
  if (whole.end <= CONTEXT_MAX) return whole;
  return sentence.end - sentence.start <= CONTEXT_MAX ? sentence : { start, end };
}
