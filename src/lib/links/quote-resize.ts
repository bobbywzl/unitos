// A link's quote grown or cut by one word at one side (SPEC.md §13): the
// four buttons beside the quote on the link card. Pure: the route reads the
// block's text and stores what this returns.

export type QuoteSide = "start" | "end";

/** The words of a text, each as its start and its end. A word is what the
    browser's word segmenter calls one, so Chinese text has words too;
    marks that touch a word stay with it. */
function words(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  if (typeof Intl.Segmenter === "function") {
    for (const s of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)) {
      if (s.isWordLike) out.push({ start: s.index, end: s.index + s.segment.length });
    }
  } else {
    for (const m of text.matchAll(/\S+/g)) out.push({ start: m.index, end: m.index + m[0].length });
  }
  // A mark with no space between it and a word goes with the word:
  // "(users)." is one step.
  return out.map((w) => {
    let { start, end } = w;
    while (start > 0 && !/[\s\p{L}\p{N}]/u.test(text[start - 1])) start--;
    while (end < text.length && !/[\s\p{L}\p{N}]/u.test(text[end])) end++;
    return { start, end };
  });
}

/** The quote's range after one step: `by` 1 takes the next word in at that
    side, -1 leaves the quote's own word at that side out. Null when the step
    cannot be made: no word is left to take in, or the quote is one word. */
export function resizeQuote(
  text: string,
  start: number,
  end: number,
  side: QuoteSide,
  by: 1 | -1,
): { start: number; end: number } | null {
  const all = words(text);
  if (side === "start") {
    if (by === 1) {
      // A quote that starts inside a word takes the rest of that word first.
      const before = all.filter((w) => w.start < start).at(-1);
      return before ? { start: before.start, end } : null;
    }
    // The first word that starts after the quote's first word.
    const first = all.find((w) => w.end > start);
    const next = first ? all.find((w) => w.start >= first.end) : undefined;
    return next && next.start < end ? { start: next.start, end } : null;
  }
  if (by === 1) {
    const after = all.find((w) => w.end > end);
    return after ? { start, end: after.end } : null;
  }
  const last = all.filter((w) => w.start < end).at(-1);
  const previous = last ? all.filter((w) => w.end <= last.start).at(-1) : undefined;
  return previous && previous.end > start ? { start, end: previous.end } : null;
}
