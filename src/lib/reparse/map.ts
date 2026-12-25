// The map from a document's rows before a re-parse to its rows after it
// (SPEC.md §5, Through a re-parse). A re-parse reads the same original
// again, so most rows come back: the same words, the same words with better
// math, two rows joined, one row cut in two, two images drawn as one figure.
// The map says, for every old row, which new rows hold what it held, and
// placeAnchor moves an anchor through it. No database and no model: the
// re-parse of an import (lib/parse/ingest.ts reparseImport, through
// lib/docs/sync.ts) and of a block document (lib/reparse/apply.ts) read the
// same map.
import { matchInText } from "@/lib/anchors/match";
import { diffSegments, remapRange } from "@/lib/anchors/remap";
import { parseRegion, regionBounds } from "@/lib/video/types";

export type MapRow = {
  id: string;
  type: string;
  text: string;
  /** 1-based PDF page, when the row has one. */
  page?: number | null;
  /** A PDF figure's region on its page. */
  region?: unknown;
};

/** Old rows and the new rows that hold what they held. `same`: one row, the
    same words. `loose`: paired by place alone, the words too different to
    compare (a formula read again, garbled words read right). */
export type MapGroup = { old: MapRow[]; new: MapRow[]; same: boolean; loose: boolean };

export type ParseMap = {
  groups: MapGroup[];
  /** The group of an old row; none when nothing took the row's place. */
  byOld: Map<string, MapGroup>;
};

const FIGURE = "FIGURE";
// Rows that are one object: an anchor takes them whole.
const OBJECTS = new Set(["EQUATION", "TABLE", "CODE"]);

// ── Words ───────────────────────────────────────────────────────────────────

function normal(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, " ").trim();
}

/** A row's words for comparing: letters and digits, case folded, a CJK
    character a word of its own. TeX command names count, so a formula read
    again shares words with itself. */
function words(text: string): Map<string, number> {
  const bag = new Map<string, number>();
  const found = text.normalize("NFKC").toLowerCase().match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}]+/gu);
  for (const w of found ?? []) bag.set(w, (bag.get(w) ?? 0) + 1);
  return bag;
}

function size(bag: Map<string, number>): number {
  let n = 0;
  for (const c of bag.values()) n += c;
  return n;
}

function shared(a: Map<string, number>, b: Map<string, number>): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let n = 0;
  for (const [w, c] of small) n += Math.min(c, large.get(w) ?? 0);
  return n;
}

function sum(bags: Map<string, number>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const bag of bags) for (const [w, c] of bag) out.set(w, (out.get(w) ?? 0) + c);
  return out;
}

/** How many words two rows share, when they are the same row read twice:
    most of the shorter row's words are in the longer one, and a short row
    shares nearly all. 0: not the same row. */
function alike(a: Map<string, number>, b: Map<string, number>): number {
  const na = size(a);
  const nb = size(b);
  if (na === 0 || nb === 0) return 0;
  const n = shared(a, b);
  const least = Math.min(na, nb);
  const most = Math.max(na, nb);
  if (least < 4) return n === least && n / most >= 0.6 ? n : 0;
  return n / least >= 0.6 && n / most >= 0.3 ? n : 0;
}

/** Whether most of a row's words stand in the other words: the row was
    joined into them. */
function within(part: Map<string, number>, whole: Map<string, number>): boolean {
  const n = size(part);
  if (n < 3) return false;
  return shared(part, whole) / n >= (n < 6 ? 0.99 : 0.7);
}

// ── Rows in order ───────────────────────────────────────────────────────────

const LCS_MAX_CELLS = 4_000_000;
const LCS_WINDOW = 64;

/** The longest run of equal keys two lists share, in order: [i, j] pairs.
    The shared start and end match as they stand; a middle past the budget
    matches forward within a window. */
function sharedRun(a: number[], b: number[]): [number, number][] {
  const pairs: [number, number][] = [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) {
    pairs.push([head, head]);
    head++;
  }
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  if (n > 0 && m > 0) {
    if (n * m > LCS_MAX_CELLS) {
      let from = head;
      for (let j = head; j < head + m; j++) {
        for (let i = from; i < Math.min(head + n, from + LCS_WINDOW); i++) {
          if (a[i] === b[j]) {
            pairs.push([i, j]);
            from = i + 1;
            break;
          }
        }
      }
    } else {
      const width = m + 1;
      const len = new Uint16Array((n + 1) * width);
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          len[i * width + j] =
            a[head + i] === b[head + j] ? len[(i + 1) * width + j + 1] + 1 : Math.max(len[(i + 1) * width + j], len[i * width + j + 1]);
        }
      }
      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (a[head + i] === b[head + j]) {
          pairs.push([head + i, head + j]);
          i++;
          j++;
        } else if (len[(i + 1) * width + j] >= len[i * width + j + 1]) i++;
        else j++;
      }
    }
  }
  for (let k = tail; k > 0; k--) pairs.push([a.length - k, b.length - k]);
  return pairs;
}

const ALIKE_MAX_CELLS = 60_000;
const ALIKE_WINDOW = 24;

/** The rows between two unchanged rows, paired where they are alike, in
    order: the pairing that shares the most words. */
function alikeRun(a: Map<string, number>[], b: Map<string, number>[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  const pairs: [number, number][] = [];
  if (n === 0 || m === 0) return pairs;
  if (n * m > ALIKE_MAX_CELLS) {
    let from = 0;
    for (let j = 0; j < m; j++) {
      let best = -1;
      let bestScore = 0;
      for (let i = from; i < Math.min(n, from + ALIKE_WINDOW); i++) {
        const score = alike(a[i], b[j]);
        if (score > bestScore) {
          best = i;
          bestScore = score;
        }
      }
      if (best >= 0) {
        pairs.push([best, j]);
        from = best + 1;
      }
    }
    return pairs;
  }
  const width = m + 1;
  const score = new Float64Array(n * m);
  const total = new Float64Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const s = alike(a[i], b[j]);
      score[i * m + j] = s;
      total[i * width + j] = Math.max(
        total[(i + 1) * width + j],
        total[i * width + j + 1],
        s > 0 ? total[(i + 1) * width + j + 1] + s : 0,
      );
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const s = score[i * m + j];
    if (s > 0 && total[i * width + j] === total[(i + 1) * width + j + 1] + s) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (total[(i + 1) * width + j] >= total[i * width + j + 1]) i++;
    else j++;
  }
  return pairs;
}

// ── Figures ─────────────────────────────────────────────────────────────────

type Box = { x1: number; y1: number; x2: number; y2: number };

/** A PDF figure's box on its page; the whole page when it has no region. */
function boxOf(row: MapRow): Box | null {
  if (row.page === null || row.page === undefined) return null;
  const region = parseRegion(row.region);
  return region ? regionBounds(region) : { x1: 0, y1: 0, x2: 100, y2: 100 };
}

/** How much of the smaller box the two boxes share, 0 to 1. */
function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  if (w <= 0 || h <= 0) return 0;
  const least = Math.min((a.x2 - a.x1) * (a.y2 - a.y1), (b.x2 - b.x1) * (b.y2 - b.y1));
  return least > 0 ? (w * h) / least : 0;
}

// ── The map ─────────────────────────────────────────────────────────────────

// Leftover rows between two matched rows pair by place only in a small slot.
const SLOT_MAX = 6;
// Words that turned into a figure were short lines: labels of a diagram.
const LABEL_MAX_CHARS = 80;
// Rows that moved are looked for across the document within this budget.
const MOVED_MAX_CELLS = 250_000;

export function mapBlocks(oldRows: MapRow[], newRows: MapRow[]): ParseMap {
  const groups: MapGroup[] = [];
  const byOld = new Map<string, MapGroup>();
  const byNew = new Map<string, MapGroup>();
  const add = (olds: MapRow[], news: MapRow[], kind: { same?: boolean; loose?: boolean } = {}) => {
    const group: MapGroup = { old: olds, new: news, same: kind.same ?? false, loose: kind.loose ?? false };
    groups.push(group);
    for (const row of olds) byOld.set(row.id, group);
    for (const row of news) byNew.set(row.id, group);
    return group;
  };

  // 1. The rows with words, unchanged and in order.
  const isText = (row: MapRow) => row.type !== FIGURE && normal(row.text) !== "";
  const a = oldRows.filter(isText);
  const b = newRows.filter(isText);
  const keys = new Map<string, number>();
  const keyOf = (row: MapRow) => {
    const key = normal(row.text);
    let id = keys.get(key);
    if (id === undefined) {
      id = keys.size;
      keys.set(key, id);
    }
    return id;
  };
  const exact = sharedRun(a.map(keyOf), b.map(keyOf));
  for (const [i, j] of exact) add([a[i]], [b[j]], { same: a[i].text === b[j].text });

  // 2. Between two unchanged rows: the rows that are alike, in order.
  const bags = new Map<string, Map<string, number>>();
  const bag = (row: MapRow) => {
    let found = bags.get(row.id + "\u0000" + row.text.length);
    if (!found) {
      found = words(row.text);
      bags.set(row.id + "\u0000" + row.text.length, found);
    }
    return found;
  };
  let ai = 0;
  let bi = 0;
  for (const [i, j] of [...exact, [a.length, b.length] as [number, number]]) {
    const olds = a.slice(ai, i);
    const news = b.slice(bi, j);
    for (const [x, y] of alikeRun(olds.map(bag), news.map(bag))) add([olds[x]], [news[y]]);
    ai = i + 1;
    bi = j + 1;
  }

  // 3. Rows joined and rows cut: a leftover row beside a changed row, its
  // words in what the changed row became (or came from).
  const absorb = (rows: MapRow[], mine: Map<string, MapGroup>, side: "old" | "new") => {
    const other = side === "old" ? "new" : "old";
    for (let changed = true; changed; ) {
      changed = false;
      for (let k = 0; k < rows.length; k++) {
        if (mine.has(rows[k].id)) continue;
        for (const near of [rows[k - 1], rows[k + 1]]) {
          const group = near && mine.get(near.id);
          if (!group || group.same) continue;
          // A group only grows on one side: rows joined, or a row cut.
          if (group[other].length > 1 && group[side].length === 1) continue;
          if (!within(bag(rows[k]), sum(group[other].map(bag)))) continue;
          const at = group[side].indexOf(near);
          group[side].splice(near === rows[k - 1] ? at + 1 : at, 0, rows[k]);
          mine.set(rows[k].id, group);
          changed = true;
          break;
        }
      }
    }
  };
  absorb(a, byOld, "old");
  absorb(b, byNew, "new");

  // The groups so far stand in the same order on both sides: they cut the
  // document into slots. A leftover row's slot is the group before it.
  const order = new Map<MapGroup, number>();
  for (const row of a) {
    const group = byOld.get(row.id);
    if (group && !order.has(group)) order.set(group, order.size);
  }
  const slotsOf = (rows: MapRow[], mine: Map<string, MapGroup>) => {
    const slots = new Map<number, MapRow[]>();
    let slot = -1;
    for (const row of rows) {
      const group = mine.get(row.id);
      const at = group ? order.get(group) : undefined;
      if (at !== undefined) slot = Math.max(slot, at);
      else if (!group) slots.set(slot, [...(slots.get(slot) ?? []), row]);
    }
    return slots;
  };

  // 4. Rows that moved (a column read in another order, a footnote placed
  // elsewhere): a leftover row with the same words, then one alike.
  const leftOld = a.filter((row) => !byOld.has(row.id) && size(bag(row)) >= 5);
  const leftNew = b.filter((row) => !byNew.has(row.id) && size(bag(row)) >= 5);
  if (leftOld.length > 0 && leftNew.length > 0) {
    const waiting = new Map<number, MapRow[]>();
    for (const row of leftNew) waiting.set(keyOf(row), [...(waiting.get(keyOf(row)) ?? []), row]);
    for (const row of leftOld) {
      const match = waiting.get(keyOf(row))?.shift();
      if (match) add([row], [match], { same: row.text === match.text });
    }
    const restOld = leftOld.filter((row) => !byOld.has(row.id));
    if (restOld.length * leftNew.length <= MOVED_MAX_CELLS) {
      for (const row of restOld) {
        let best: MapRow | null = null;
        let bestScore = 0;
        for (const candidate of leftNew) {
          if (byNew.has(candidate.id)) continue;
          const na = size(bag(row));
          const nb = size(bag(candidate));
          const n = shared(bag(row), bag(candidate));
          // Stricter than rows in order: nothing but the words says these are one row.
          if (n / Math.max(na, nb) >= 0.7 && n > bestScore) {
            best = candidate;
            bestScore = n;
          }
        }
        if (best) add([row], [best]);
      }
    }
  }

  // 5. Figures: the same caption, then the same place on the page, so two
  // images the new parse draws as one figure both go to it.
  const oldFigures = oldRows.filter((row) => row.type === FIGURE);
  const newFigures = newRows.filter((row) => row.type === FIGURE);
  const byCaption = new Map<string, MapRow[]>();
  for (const row of newFigures) {
    const caption = normal(row.text);
    if (caption) byCaption.set(caption, [...(byCaption.get(caption) ?? []), row]);
  }
  const captionCount = new Map<string, number>();
  for (const row of oldFigures) {
    const caption = normal(row.text);
    if (caption) captionCount.set(caption, (captionCount.get(caption) ?? 0) + 1);
  }
  const captionSeen = new Map<string, number>();
  for (const row of oldFigures) {
    const caption = normal(row.text);
    const same = caption ? byCaption.get(caption) : undefined;
    if (!same) continue;
    // As many old figures as new ones share the caption: each its own, in
    // order. Else the place on the page decides, below.
    if (captionCount.get(caption) !== same.length) continue;
    const rank = captionSeen.get(caption) ?? 0;
    captionSeen.set(caption, rank + 1);
    add([row], [same[rank]], { same: row.text === same[rank].text });
  }
  for (const row of oldFigures) {
    if (byOld.has(row.id)) continue;
    const box = boxOf(row);
    if (!box) continue;
    const over = newFigures
      .filter((f) => f.page === row.page)
      .map((f) => ({ f, share: overlap(box, boxOf(f) ?? box) }))
      .filter((o) => o.share >= 0.5)
      .sort((x, y) => y.share - x.share)
      .map((o) => o.f);
    if (over.length === 0) continue;
    // The figure that covers it most comes first: an anchor on the old
    // figure lands there. Another old figure went to it already: joined.
    const taken = byNew.get(over[0].id);
    if (taken) {
      taken.old.push(row);
      byOld.set(row.id, taken);
    } else {
      add([row], over.filter((f) => !byNew.has(f.id)));
    }
  }

  // 6. What is left, slot by slot: the rows between the same two matched
  // rows before and after hold the same piece of the original.
  const oldSlots = slotsOf(oldRows, byOld);
  const newSlots = slotsOf(newRows, byNew);
  for (const [slot, olds] of oldSlots) {
    const news = newSlots.get(slot) ?? [];
    const free = (rows: MapRow[], mine: Map<string, MapGroup>) => rows.filter((row) => !mine.has(row.id));
    const figure = (row: MapRow) => row.type === FIGURE;
    const worded = (row: MapRow) => row.type !== FIGURE && normal(row.text) !== "";

    // Figures with figures.
    const of = free(olds, byOld).filter(figure);
    const nf = free(news, byNew).filter(figure);
    const slotFigures = news.filter(figure);
    if (of.length > 0 && nf.length > 0) {
      if (nf.length === 1 || of.length === 1) add(of, nf, { loose: true });
      else of.forEach((row, k) => {
        const to = nf[Math.min(k, nf.length - 1)];
        const group = byNew.get(to.id);
        if (group) {
          group.old.push(row);
          byOld.set(row.id, group);
        } else add([row], [to], { loose: true });
      });
    } else if (of.length > 0 && slotFigures.length > 0) {
      // Every new figure here is taken: the old figure joins the nearest.
      for (const row of of) {
        const group = byNew.get(slotFigures[slotFigures.length - 1].id);
        if (group) {
          group.old.push(row);
          byOld.set(row.id, group);
        }
      }
    }

    // Rows with rows.
    const ot = free(olds, byOld).filter(worded);
    const nt = free(news, byNew).filter(worded);
    if (ot.length > 0 && nt.length > 0) {
      if (ot.length === nt.length) ot.forEach((row, k) => add([row], [nt[k]], { loose: true }));
      else if (ot.length === 1 || nt.length === 1 || (ot.length <= SLOT_MAX && nt.length <= SLOT_MAX)) add(ot, nt, { loose: true });
    }

    // A figure read as a table, a formula, or code now.
    const figuresLeft = free(olds, byOld).filter(figure);
    const objects = news.filter((row) => OBJECTS.has(row.type));
    if (figuresLeft.length > 0 && objects.length > 0) {
      figuresLeft.forEach((row, k) => {
        const to = objects[Math.min(k, objects.length - 1)];
        const group = byNew.get(to.id);
        if (group && !group.same) {
          group.old.push(row);
          byOld.set(row.id, group);
        } else if (!group) add([row], [to], { loose: true });
      });
    }

    // A diagram's labels, read as lines of words before, drawn in a figure now.
    const labels = free(olds, byOld).filter(worded);
    if (labels.length > 0 && labels.length <= SLOT_MAX && slotFigures.length > 0 && labels.every((row) => row.text.length <= LABEL_MAX_CHARS)) {
      const to = slotFigures[0];
      const group = byNew.get(to.id);
      for (const row of labels) {
        if (group) {
          group.old.push(row);
          byOld.set(row.id, group);
        }
      }
      if (!group) add(labels, [to], { loose: true });
    }
  }
  return { groups, byOld };
}

/** The ids the new rows take from the old (SPEC.md §29): a new row that is
    one old row read again keeps the old row's id, so what is keyed to the
    row stays with it. A figure never keeps its id: its image route's answer
    is cached under the id. New id → old id. */
export function carriedIds(map: ParseMap): Map<string, string> {
  const out = new Map<string, string>();
  for (const group of map.groups) {
    if (group.old.length !== 1 || group.new.length !== 1) continue;
    if (group.old[0].type === FIGURE || group.new[0].type === FIGURE) continue;
    out.set(group.new[0].id, group.old[0].id);
  }
  return out;
}

/** The map with the new rows under the ids they carry. */
export function withCarried(map: ParseMap, ids: Map<string, string>): ParseMap {
  if (ids.size === 0) return map;
  const groups = map.groups.map((group) => ({
    ...group,
    new: group.new.map((row) => (ids.has(row.id) ? { ...row, id: ids.get(row.id) as string } : row)),
  }));
  const byOld = new Map<string, MapGroup>();
  for (const group of groups) for (const row of group.old) byOld.set(row.id, group);
  return { groups, byOld };
}

/** For what is keyed to a whole row (a jotting, the reading position): the
    new row an old row's place is in now. Old id → new id, where they differ. */
export function movedRows(map: ParseMap): Map<string, string> {
  const out = new Map<string, string>();
  for (const group of map.groups) {
    if (group.new.length === 0) continue;
    group.old.forEach((row, k) => {
      const to = group.new[Math.min(k, group.new.length - 1)];
      if (to.id !== row.id) out.set(row.id, to.id);
    });
  }
  return out;
}

// ── An anchor through the map ───────────────────────────────────────────────

export type MapAnchor = {
  blockId: string;
  startOffset: number;
  endOffset: number;
  /** The words the anchor covers. */
  quote: string;
  prefix: string;
  suffix: string;
};

export type MapSpan = { blockId: string; start: number; end: number };

const JOIN = "\n";

/** An inline equation is `$tex$` in a row's words, and an anchor takes it
    whole (lib/docs/blocks.ts mathWords): an end inside one moves out of it. */
function aroundMath(text: string, start: number, end: number): [number, number] {
  const re = /\$[^$\n]+\$/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const from = m.index;
    const to = from + m[0].length;
    if (start > from && start < to) start = from;
    if (end > from && end < to) end = to;
    if (from >= end) break;
  }
  return [start, end];
}

function trimmed(text: string, start: number, end: number): [number, number] | null {
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  return end > start ? [start, end] : null;
}

/** A range of the group's new words, as a span in the new row that holds
    most of it. */
function spanOf(rows: MapRow[], starts: number[], from: number, to: number): MapSpan | null {
  let best: MapSpan | null = null;
  rows.forEach((row, k) => {
    if (row.type === FIGURE) return;
    const cut = trimmed(row.text, Math.max(from - starts[k], 0), Math.min(to - starts[k], row.text.length));
    if (!cut) return;
    const [start, end] = aroundMath(row.text, cut[0], cut[1]);
    if (!best || end - start > best.end - best.start) best = { blockId: row.id, start, end };
  });
  return best;
}

function whole(row: MapRow): MapSpan {
  return { blockId: row.id, start: 0, end: row.text.length };
}

type Segment = ReturnType<typeof diffSegments>[number];

/** A changed stretch with as many words after as before is the same words
    read again, one for one (a typo read right, a symbol as TeX): each old
    word maps to its new word, so an anchor that ends inside the stretch
    ends at the same word. */
function wordForWord(segments: Segment[], before: string, after: string): Segment[] {
  const out: Segment[] = [];
  const tokens = (text: string, from: number, to: number) => {
    const found: [number, number][] = [];
    const re = /\S+/g;
    const part = text.slice(from, to);
    let m: RegExpExecArray | null;
    while ((m = re.exec(part))) found.push([from + m.index, from + m.index + m[0].length]);
    return found;
  };
  for (const seg of segments) {
    const olds = seg.matched ? [] : tokens(before, seg.oldStart, seg.oldEnd);
    const news = seg.matched ? [] : tokens(after, seg.newStart, seg.newEnd);
    if (olds.length < 2 || olds.length !== news.length) {
      out.push(seg);
      continue;
    }
    let oldAt = seg.oldStart;
    let newAt = seg.newStart;
    const gap = (oldEnd: number, newEnd: number) => {
      if (oldEnd > oldAt || newEnd > newAt) {
        out.push({ oldStart: oldAt, oldEnd, newStart: newAt, newEnd, matched: oldEnd - oldAt === newEnd - newAt && oldEnd > oldAt });
      }
      oldAt = oldEnd;
      newAt = newEnd;
    };
    olds.forEach(([from, to], k) => {
      gap(from, news[k][0]);
      out.push({ oldStart: from, oldEnd: to, newStart: news[k][0], newEnd: news[k][1], matched: false });
      oldAt = to;
      newAt = news[k][1];
    });
    gap(seg.oldEnd, seg.newEnd);
  }
  return out;
}

/** Where an anchor stands after the re-parse; null when nothing took its
    row's place, or its words are gone from what did. */
export function placeAnchor(map: ParseMap, anchor: MapAnchor): MapSpan | null {
  const group = map.byOld.get(anchor.blockId);
  const row = group?.old.find((r) => r.id === anchor.blockId);
  if (!group || !row || group.new.length === 0) return null;
  const at = group.old.indexOf(row);
  const texts = group.new.filter((r) => r.type !== FIGURE);
  const figures = group.new.filter((r) => r.type === FIGURE);

  // A figure's anchor, and words that became a figure: the figure whole —
  // the one with the anchor's caption, else the one that covers it most.
  if (row.type === FIGURE || texts.length === 0) {
    const to = figures.find((f) => f.text === anchor.quote) ?? figures[0] ?? texts[Math.min(at, texts.length - 1)];
    return whole(to);
  }
  if (group.same) return { blockId: group.new[0].id, start: anchor.startOffset, end: anchor.endOffset };

  // The same words, in what the row became.
  const selector = { quotedText: anchor.quote, prefix: anchor.prefix, suffix: anchor.suffix };
  const ordered = [texts[Math.min(at, texts.length - 1)], ...texts];
  for (const to of ordered) {
    const hit = anchor.quote ? matchInText(to.text, selector) : null;
    if (hit) return { blockId: to.id, start: hit.start, end: hit.end };
  }

  // An anchor on its whole row stays on the whole row.
  const covers = trimmed(row.text, anchor.startOffset, anchor.endOffset);
  const full = trimmed(row.text, 0, row.text.length);
  if (covers && full && covers[0] === full[0] && covers[1] === full[1] && group.old.length === 1 && texts.length === 1) {
    return whole(texts[0]);
  }
  if (OBJECTS.has(row.type) && texts.length === 1 && OBJECTS.has(texts[0].type)) return whole(texts[0]);

  const oldStarts: number[] = [];
  let oldText = "";
  group.old.forEach((r, k) => {
    if (k > 0) oldText += JOIN;
    oldStarts.push(oldText.length);
    oldText += r.text;
  });
  const newStarts: number[] = [];
  let newText = "";
  group.new.forEach((r, k) => {
    if (k > 0) newText += JOIN;
    newStarts.push(newText.length);
    newText += r.type === FIGURE ? "" : r.text;
  });
  const start = oldStarts[at] + Math.min(anchor.startOffset, row.text.length);
  const end = oldStarts[at] + Math.min(anchor.endOffset, row.text.length);
  if (end <= start || oldText.length === 0) return null;

  // The words changed: the anchor follows the words that stayed around it.
  if (!group.loose) {
    const moved = remapRange(wordForWord(diffSegments(oldText, newText), oldText, newText), start, end);
    if (moved.orphaned) return null;
    // Words read again inside the anchor stay inside it. A range that grew
    // past any reading of the same words is the wrong range.
    if (moved.end - moved.start <= (end - start) * 4 + 80) return spanOf(group.new, newStarts, moved.start, moved.end);
  }

  // Paired by place alone: the same share of the row, at whole words.
  const scale = newText.length / oldText.length;
  let from = Math.round(start * scale);
  let to = Math.max(Math.round(end * scale), from + 1);
  while (from > 0 && /\S/.test(newText[from - 1]) && /\S/.test(newText[from] ?? "")) from--;
  while (to < newText.length && /\S/.test(newText[to - 1] ?? "") && /\S/.test(newText[to])) to++;
  return spanOf(group.new, newStarts, from, Math.min(to, newText.length));
}
