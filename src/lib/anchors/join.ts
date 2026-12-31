// Segments of one selection that do not touch (SPEC.md §5, Passages): the
// reader holds Ctrl or ⌘ and selects more words, and the words join the
// selection the toolbar is open on. A block can hold several segments; two
// segments of one block that overlap or touch are one segment.

const CONTEXT = 32; // prefix/suffix length (SPEC.md §5)

export type JoinSegment = {
  blockId: string;
  startOffset: number;
  endOffset: number;
  quotedText: string;
  prefix: string;
  suffix: string;
};

/** The segments as one selection: in the document's block order, then by
    place in the block, with the segments of one block that overlap or touch
    made one. `textOf` gives a block's text, to read the joined words again;
    segments of a block with no text known stay as they are, the copies out. */
export function joinSegments<T extends JoinSegment>(
  segments: readonly T[],
  rank: (blockId: string) => number,
  textOf: (blockId: string) => string | null,
): T[] {
  const sorted = segments
    .map((segment, i) => ({ segment, i }))
    .sort((a, b) => rank(a.segment.blockId) - rank(b.segment.blockId) || a.segment.startOffset - b.segment.startOffset || a.i - b.i)
    .map((x) => x.segment);
  const out: T[] = [];
  for (const segment of sorted) {
    const last = out[out.length - 1];
    if (!last || last.blockId !== segment.blockId || segment.startOffset > last.endOffset) {
      out.push(segment);
      continue;
    }
    if (segment.endOffset <= last.endOffset) continue;
    const text = textOf(segment.blockId);
    if (text === null) {
      out.push(segment);
      continue;
    }
    const start = last.startOffset;
    const end = segment.endOffset;
    out[out.length - 1] = {
      ...last,
      endOffset: end,
      quotedText: text.slice(start, end),
      prefix: text.slice(Math.max(0, start - CONTEXT), start),
      suffix: text.slice(end, end + CONTEXT),
    };
  }
  return out;
}
