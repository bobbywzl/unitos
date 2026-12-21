import {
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

/** Why a proposed link is left out. copy: the two passages hold the same
    words. held: the project holds a link between the same two blocks.
    overlap: its two passages overlap a taken link's. passage, part, pair:
    the block, the part, or the pair of documents has its links. max: the
    command has its links. */
export type LinkDrop = "copy" | "held" | "overlap" | "passage" | "part" | "pair" | "max";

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
  const count = (map: Map<string, number>, key: string) => map.get(key) ?? 0;

  function take({ from, to }: LinkEnds): LinkDrop | null {
    if (taken.length >= max) return "max";
    // A link joins two passages by meaning. The same words twice is a copy.
    if (copyOf(from.quotedText, to.quotedText)) return "copy";
    if (heldPairs.has(pairOf(from.blockId, to.blockId))) return "held";
    // Every link of a command makes a different point.
    if (taken.some((k) => overlappingLinks(k, { from, to }))) return "overlap";
    if (
      count(perPassage, from.blockId) >= STITCH_LINKS_PER_PASSAGE ||
      count(perPassage, to.blockId) >= STITCH_LINKS_PER_PASSAGE
    )
      return "passage";
    // A pair's links spread over the parts of each document.
    const partKeys = [
      [input.partOf.get(from.blockId), to.documentId],
      [input.partOf.get(to.blockId), from.documentId],
    ].flatMap(([part, other]) => (part ? [`${part}|${other}`] : []));
    if (partKeys.some((k) => count(perPart, k) >= STITCH_LINKS_PER_PART)) return "part";
    const pair = pairOf(from.documentId, to.documentId);
    if (input.documents >= 3 && count(perPair, pair) >= STITCH_LINKS_PER_PAIR) return "pair";

    for (const k of partKeys) perPart.set(k, count(perPart, k) + 1);
    perPassage.set(from.blockId, count(perPassage, from.blockId) + 1);
    perPassage.set(to.blockId, count(perPassage, to.blockId) + 1);
    perPair.set(pair, count(perPair, pair) + 1);
    heldPairs.add(pairOf(from.blockId, to.blockId));
    taken.push({ from, to });
    return null;
  }

  return { take, taken };
}
