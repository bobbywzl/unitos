// The steps of a link's quote (lib/links/quote-resize.ts).
//   npx tsx scripts/qa/quote-resize-check.ts
import { resizeQuote } from "../../src/lib/links/quote-resize";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}

const text = "Paid clicks rose (sharply), and cost per click fell.";
const at = (quote: string) => ({ start: text.indexOf(quote), end: text.indexOf(quote) + quote.length });
const step = (quote: string, side: "start" | "end", by: 1 | -1) => {
  const q = at(quote);
  const r = resizeQuote(text, q.start, q.end, side, by);
  return r ? text.slice(r.start, r.end) : null;
};

check("a word more at the end", step("clicks rose", "end", 1), "clicks rose (sharply),");
check("a word less at the end", step("clicks rose (sharply),", "end", -1), "clicks rose");
check("a word more at the start", step("clicks rose", "start", 1), "Paid clicks rose");
check("a word less at the start", step("Paid clicks rose", "start", -1), "clicks rose");
check("the marks go with their word", step("rose", "end", 1), "rose (sharply),");
check("no word before the first", step("Paid clicks", "start", 1), null);
check("no word after the last", step("click fell.", "end", 1), null);
check("one word stays", step("rose", "end", -1), null);
check("one word stays, from the start", step("rose", "start", -1), null);
check("a quote cut inside a word ends on the word", step("clicks ro", "end", 1), "clicks rose");
const zh = "我们继续投资机器学习。";
const r = resizeQuote(zh, 2, 4, "end", 1);
check("Chinese text has words", r !== null && r.end > 4 && r.start === 2, true);

process.exit(failed ? 1 : 0);
