// A search in the notes lights up the words it found (SPEC.md §6). One
// splitter for every surface that paints a hit — the title row, the rendered
// body, the collapsed line — so they all light up the same runs.

export type TextRun = { text: string; hit: boolean };

/** The text cut into runs: the runs that match the needle, case-insensitive,
    and the runs between them. An empty needle is one run that is no hit. */
export function splitHits(text: string, needle: string): TextRun[] {
  const wanted = needle.trim().toLowerCase();
  if (!wanted || !text) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const runs: TextRun[] = [];
  let at = 0;
  for (let i = lower.indexOf(wanted, at); i !== -1; i = lower.indexOf(wanted, at)) {
    if (i > at) runs.push({ text: text.slice(at, i), hit: false });
    runs.push({ text: text.slice(i, i + wanted.length), hit: true });
    at = i + wanted.length;
  }
  if (at < text.length) runs.push({ text: text.slice(at), hit: false });
  return runs.length > 0 ? runs : [{ text, hit: false }];
}

/** The text the search lights up: the query as typed, unless it looks for a
    note id ("#k3x9pq"), which lights nothing. */
export function searchHit(query: string | undefined): string {
  const needle = query?.trim() ?? "";
  return needle && !needle.startsWith("#") ? needle : "";
}

/** The text's first line that holds the needle, as words (its line marker
    and inline marks taken off), started a little before the match when the
    match sits far into a long line; null when no line holds it. A narrow
    row (an annotation's) asks for a short lead, so the match is in view. */
export function matchLine(content: string, needle: string, narrow = false): string | null {
  const [far, lead] = narrow ? [10, 8] : [40, 20];
  const wanted = needle.toLowerCase();
  for (const raw of content.split("\n")) {
    const text = raw
      .replace(/^\s*(?:#{1,6}|[-*+](?:\s\[[ xX]\])?|\d{1,3}[.)]|>)\s*/, "")
      .replace(/[*_~`]+/g, "")
      .trim();
    const at = text.toLowerCase().indexOf(wanted);
    if (at === -1) continue;
    return at > far ? `…${text.slice(at - lead).trimStart()}` : text;
  }
  return null;
}
