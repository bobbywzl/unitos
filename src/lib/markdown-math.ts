// Math in markdown (SPEC.md §7): an answer writes a formula in LaTeX, $…$
// inside a sentence and $$…$$ on lines of its own; \(…\) and \[…\] are read
// too. The markdown parser would read TeX as markdown (an underscore opens
// emphasis, a backslash escapes), so each formula is taken out before the
// parser runs and stands in the text as inline code: `umath:i:<tex>` or
// `umath:d:<tex>`, the TeX percent-encoded. The code override draws it with
// KaTeX (components/markdown-rich.tsx). Code keeps its dollars: a fence and
// an inline code span are never read.
//
// A note holds prices ("$5 and $10") and escaped brackets ("\[draft\]"), and
// old notes must draw as they did. So a single dollar opens a formula only
// by pandoc's rule: no space after the opening dollar, no space before the
// closing one, no digit after it, both on one line. \(…\) and \[…\] count
// only when what they hold reads as TeX (a backslash, ^, _, or =).

export const MATH_CODE = "umath:";

const TEX_SIGN = /[\\^_=]/;
const FENCE = /^\s*(```+|~~~+)/;

function code(display: boolean, tex: string): string {
  return `\`${MATH_CODE}${display ? "d" : "i"}:${encodeURIComponent(tex)}\``;
}

/** The formula a code span stands for, null for any other code. `raw` is the
    formula as it was written, shown when KaTeX cannot draw it. */
export function mathOfCode(text: string): { tex: string; display: boolean; raw: string } | null {
  if (!text.startsWith(MATH_CODE)) return null;
  const display = text[MATH_CODE.length] === "d";
  let tex: string;
  try {
    tex = decodeURIComponent(text.slice(MATH_CODE.length + 2)).trim();
  } catch {
    return null;
  }
  return { tex, display, raw: display ? `$$${tex}$$` : `$${tex}$` };
}

/** Where the formula that opens at `at` closes: the index of `close`, -1 when
    it does not. A blank line ends the search: a formula never crosses one. */
function closeOf(text: string, at: number, close: string, oneLine: boolean): number {
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    if (c === "\n" && (oneLine || text[i + 1] === "\n")) return -1;
    if (c === "\\" && !text.startsWith(close, i)) {
      i++;
      continue;
    }
    if (text.startsWith(close, i)) return i;
  }
  return -1;
}

/** One stretch of text outside every fence, its formulas turned to code. */
function mathInText(text: string): string {
  let out = "";
  let at = 0;
  const flush = (to: number) => {
    out += text.slice(at, to);
  };
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    // An inline code span: a run of backticks to the next run as long.
    if (c === "`") {
      let run = 1;
      while (text[i + run] === "`") run++;
      const end = text.indexOf("`".repeat(run), i + run);
      i = end === -1 ? i + run : end + run;
      continue;
    }
    if (c === "\\") {
      const next = text[i + 1];
      if (next === "[" || next === "(") {
        const display = next === "[";
        const end = closeOf(text, i + 2, display ? "\\]" : "\\)", false);
        const tex = end === -1 ? "" : text.slice(i + 2, end);
        if (tex.trim() !== "" && TEX_SIGN.test(tex)) {
          flush(i);
          out += code(display, tex);
          i = at = end + 2;
          continue;
        }
      }
      // An escaped character, a dollar too, is not a formula's start.
      i += 2;
      continue;
    }
    if (c === "$") {
      if (text[i + 1] === "$") {
        const end = closeOf(text, i + 2, "$$", false);
        const tex = end === -1 ? "" : text.slice(i + 2, end);
        if (tex.trim() !== "") {
          flush(i);
          out += code(true, tex);
          i = at = end + 2;
          continue;
        }
        i += 2;
        continue;
      }
      const after = text[i + 1];
      if (after !== undefined && !/\s/.test(after)) {
        const end = closeOf(text, i + 1, "$", true);
        if (end !== -1 && !/\s/.test(text[end - 1]) && !/\d/.test(text[end + 1] ?? "")) {
          flush(i);
          out += code(false, text.slice(i + 1, end));
          i = at = end + 1;
          continue;
        }
      }
    }
    i++;
  }
  flush(text.length);
  return out;
}

/** Markdown with every formula turned to code. A formula written over
    several lines becomes one line, so `lineOf` says which line of the text
    as written each line of the result came from; null when no line moved. */
export function mathToCode(text: string): { text: string; lineOf: number[] | null } {
  if (!text.includes("$") && !text.includes("\\(") && !text.includes("\\[")) return { text, lineOf: null };
  const lines = text.split("\n");
  const out: string[] = [];
  const lineOf: number[] = [];
  let moved = false;
  // A stretch of lines outside every fence, read as one text.
  let stretch: string[] = [];
  let stretchAt = 0;
  const flush = () => {
    if (stretch.length === 0) return;
    const source = stretch.join("\n");
    const made = mathInText(source);
    if (made === source) {
      stretch.forEach((line, k) => {
        out.push(line);
        lineOf.push(stretchAt + k);
      });
    } else {
      // Each line of the result starts where a line as written started,
      // or inside a formula that took the lines after its first.
      const madeLines = made.split("\n");
      if (madeLines.length !== stretch.length) moved = true;
      let from = 0;
      for (const line of madeLines) {
        out.push(line);
        lineOf.push(stretchAt + from);
        // The lines as written that this line of the result holds.
        const codes = line.match(/`umath:[di]:[^`]*`/g) ?? [];
        let held = 1;
        for (const one of codes) held += (decodeURIComponent(one.slice(9, -1)).match(/\n/g) ?? []).length;
        from += held;
      }
    }
    stretch = [];
  };
  let fence: string | null = null;
  lines.forEach((line, n) => {
    const mark = FENCE.exec(line)?.[1] ?? null;
    if (fence === null && mark === null) {
      if (stretch.length === 0) stretchAt = n;
      stretch.push(line);
      return;
    }
    flush();
    out.push(line);
    lineOf.push(n);
    if (fence === null) fence = mark;
    else if (mark !== null && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
  });
  flush();
  return { text: out.join("\n"), lineOf: moved ? lineOf : null };
}
