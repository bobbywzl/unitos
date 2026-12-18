// What an edit changed, for its History entry (SPEC.md §12): the words that
// went, the words that came, and a few words each side to place them. The
// whole paragraph before and after reads as two paragraphs; the change
// alone reads as the edit.

/** One stretch of an edit's words: unchanged, taken out, or put in. */
export type DiffPart = { kind: "same" | "removed" | "added"; text: string };

const CONTEXT = 48; // characters of unchanged text each side
const CHANGE_MAX = 220; // characters of each changed stretch shown

// Words, and each run of spaces or CJK character on its own, so a change
// inside Chinese text is not the whole sentence.
const TOKEN = /\s+|[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]|[^\s\u3400-\u9fff\u3000-\u303f\uff00-\uffef]+/g;
const tokens = (text: string) => text.match(TOKEN) ?? [];

function clip(text: string, max: number, from: "start" | "end"): string {
  if (text.length <= max) return text;
  if (from === "end") {
    const cut = text.slice(text.length - max);
    const space = cut.indexOf(" ");
    return `…${space >= 0 && space < max / 2 ? cut.slice(space + 1) : cut}`;
  }
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${space > max / 2 ? cut.slice(0, space) : cut}…`;
}

const LCS_MAX = 250_000; // cells of the table: past this, the ends alone are compared
const GAP_MAX = 2 * CONTEXT; // unchanged characters between two changes shown whole

/** The tokens two lists share, in order, as pairs of indexes. */
function common(a: string[], b: string[]): [number, number][] {
  if (a.length * b.length > LCS_MAX) return [];
  const w = b.length + 1;
  const table = new Uint16Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * w + j] = a[i] === b[j] ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (table[(i + 1) * w + j] >= table[i * w + j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** The change between two plain texts, by whole words: each stretch taken
    out and put in, with the unchanged words between them, the first and the
    last unchanged stretch cut to a few words. Empty when nothing changed. */
export function editDiff(before: string, after: string): DiffPart[] {
  const a = tokens(before);
  const b = tokens(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  if (start === endA && start === endB) return [];
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const parts: DiffPart[] = [];
  const push = (kind: DiffPart["kind"], text: string) => {
    if (!text) return;
    const last = parts[parts.length - 1];
    if (last && last.kind === kind) last.text += text;
    else parts.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  const pairs = common(midA, midB);
  for (const [x, y] of [...pairs, [midA.length, midB.length] as [number, number]]) {
    push("removed", midA.slice(i, x).join(""));
    push("added", midB.slice(j, y).join(""));
    if (x < midA.length) push("same", midA[x]);
    i = x + 1;
    j = y + 1;
  }
  const shown = parts.map((p) =>
    p.kind === "same"
      ? { ...p, text: p.text.length > GAP_MAX ? `${clip(p.text, CONTEXT, "start")} ${clip(p.text, CONTEXT, "end")}` : p.text }
      : { ...p, text: clip(p.text, CHANGE_MAX, "start") },
  );
  const lead = clip(a.slice(0, start).join(""), CONTEXT, "end");
  const tail = clip(a.slice(endA).join(""), CONTEXT, "start");
  return [
    ...(lead ? [{ kind: "same" as const, text: lead }] : []),
    ...shown,
    ...(tail ? [{ kind: "same" as const, text: tail }] : []),
  ];
}
