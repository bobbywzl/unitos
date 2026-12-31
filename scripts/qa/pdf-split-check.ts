// The split plan's rules (lib/pdf-split.ts, SPEC.md §15) on made-up PDFs:
// page facts written here, no file read. Run: npx tsx scripts/qa/pdf-split-check.ts
import { cutSlices, planCuts, readCuts, sliceFilename, splitPlan, splitRanges, type OutlineEntry, type PageFacts } from "@/lib/pdf-split";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
}

type Stretch = { pages: number; look?: string; wide?: boolean; line?: string; numbered?: boolean; startAt?: number; chars?: number };
/** Pages of one document: its look, its running line, its page numbers from 1. */
function stretch({ pages, look = "serif|10", wide = false, line, numbered = false, startAt = 1, chars = 3000 }: Stretch): PageFacts[] {
  return Array.from({ length: pages }, (_, i) => ({
    width: wide ? 960 : 612,
    height: wide ? 540 : 792,
    chars,
    look,
    margins: [...(line ? [line] : []), ...(numbered ? ["#"] : [])],
    number: numbered ? startAt + i : null,
    headlines: [`Title ${look} ${i}`],
  }));
}
const cuts = (pages: PageFacts[], outline: OutlineEntry[] = []) => planCuts(splitPlan(pages, outline));

// A document, slides, a document: the page size cuts.
check(
  "slides between two documents",
  cuts([...stretch({ pages: 6 }), ...stretch({ pages: 10, wide: true, look: "sans-serif|14", chars: 600 }), ...stretch({ pages: 12 })]),
  [7, 17],
);
check(
  "slides are named Slides",
  splitPlan([...stretch({ pages: 6 }), ...stretch({ pages: 16, wide: true, look: "sans-serif|14", chars: 600 })]).slices.map((slice) => slice.kind),
  ["document", "slides"],
);
// One wide page in a report, and a cover of its own size: no cut.
check("one wide page in a report", cuts([...stretch({ pages: 10 }), ...stretch({ pages: 1, wide: true }), ...stretch({ pages: 12 })]), []);
check("a cover of its own size", cuts([...stretch({ pages: 1, wide: true }), ...stretch({ pages: 30 })]), []);
// Under the threshold nothing is proposed.
check("a short PDF", cuts([...stretch({ pages: 6 }), ...stretch({ pages: 8, wide: true })]), []);
// Two agreements joined: the numbers begin again and a running line begins.
check(
  "page numbers begin again",
  cuts([...stretch({ pages: 30, line: "agreement a", numbered: true }), ...stretch({ pages: 30, line: "agreement b", numbered: true })]),
  [31],
);
// A book: chapters with their own running lines, numbers that run on, a
// deep outline, a bibliography set smaller.
const book = [
  ...stretch({ pages: 8, look: "serif|10.5" }),
  ...stretch({ pages: 30, line: "chapter one", numbered: true }),
  ...stretch({ pages: 30, line: "chapter two", numbered: true, startAt: 31 }),
  ...stretch({ pages: 10, look: "serif|8", line: "bibliography", numbered: true, startAt: 61 }),
];
check(
  "a book with a deep outline",
  cuts(book, [
    { title: "Preface", page: 3, inside: 0 },
    { title: "One", page: 9, inside: 12 },
    { title: "Two", page: 39, inside: 14 },
    { title: "Bibliography", page: 69, inside: 0 },
  ]),
  [],
);
check("a book with no outline", cuts(book), []);
// Files joined with one bookmark each: a new look at a bookmark cuts, and
// the bookmark names the document.
const pack = [...stretch({ pages: 12, look: "sans-serif|8" }), ...stretch({ pages: 1, look: "sans-serif|16", chars: 900 }), ...stretch({ pages: 20, look: "serif|11" })];
const bookmarks = [
  { title: "Memo", page: 1, inside: 0 },
  { title: "Map", page: 13, inside: 0 },
  { title: "Agreement", page: 14, inside: 0 },
];
check("bookmarks of joined files", cuts(pack, bookmarks), [13, 14]);
check("a bookmark names its slice", splitPlan(pack, bookmarks).slices.map((slice) => slice.name), ["Memo", "Map", "Agreement"]);
// No outline: a running line stops and the look changes.
check(
  "a running line stops, the look changes",
  cuts([...stretch({ pages: 20, line: "report one", look: "sans-serif|12" }), ...stretch({ pages: 14, look: "serif|9" })]),
  [21],
);
// A change of look alone (an exhibit set larger) is no cut.
check("a change of look alone", cuts([...stretch({ pages: 20 }), ...stretch({ pages: 6, look: "sans-serif|16" })]), []);

// The reader's own cuts.
check("cuts read", readCuts("13, 5 24", 206), { cuts: [5, 13, 24] });
check("page 1 is no cut", readCuts("1", 206), { error: "past" });
check("a cut past the last page", readCuts("300", 206), { error: "past" });
check("words are no cut", readCuts("5-7", 206), { error: "format" });
check("no cut", readCuts("", 206), { cuts: [] });
check("slices of the cuts", cutSlices([5, 13], 20), [[1, 4], [5, 12], [13, 20]]);
check("chosen pages, cut", splitRanges([[3, 8], [15, 18]], [5, 13], 20), [[[3, 4]], [[5, 8]], [[15, 18]]]);
check("a slice's file name", sliceFilename("Pack.pdf", [[5, 12]]), "Pack (p. 5–12).pdf");

console.log(failed === 0 ? "\nAll checks pass." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
