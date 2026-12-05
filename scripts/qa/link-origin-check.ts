// The origin of a quote on a generated document: the annotation or the note
// its passage belongs to, or none (lib/link-origin.ts).
// Run: npx tsx --tsconfig tsconfig.json scripts/qa/link-origin-check.ts
import { linkOrigin, type OriginAnchor } from "@/lib/link-origin";

let failed = 0;
function check(name: string, got: string | null, want: string | null) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got:  ${got}\n     want: ${want}`}`);
}

const anchor = (sourceId: string, start: number, end: number, annotation: boolean): OriginAnchor => ({
  sourceId,
  noteId: `note-of-${sourceId}`,
  start,
  end,
  annotation,
});
const origin = (start: number, end: number, anchors: OriginAnchor[]) => {
  const hit = linkOrigin({ start, end }, anchors);
  return hit ? `${hit.kind}:${hit.sourceId}` : null;
};

check("no anchor: the passage alone", origin(10, 60, []), null);
check("an annotation on the same words", origin(10, 60, [anchor("a", 10, 60, true)]), "annotation:a");
check("a note that quotes the same words", origin(10, 60, [anchor("n", 10, 60, false)]), "note:n");
check("the note's id travels", linkOrigin({ start: 10, end: 60 }, [anchor("n", 10, 60, false)])?.noteId ?? null, "note-of-n");
check("an annotation inside the passage", origin(0, 200, [anchor("a", 40, 90, true)]), "annotation:a");
check("a passage inside an annotation", origin(40, 90, [anchor("a", 0, 200, true)]), "annotation:a");
check("an anchor elsewhere in the block", origin(10, 60, [anchor("a", 100, 150, true)]), null);
check("an anchor that ends where the passage starts", origin(60, 120, [anchor("a", 10, 60, true)]), null);
check("an anchor that touches the passage by a word", origin(10, 110, [anchor("a", 105, 205, true)]), null);
check("an anchor that shares half its words", origin(10, 110, [anchor("a", 60, 160, true)]), "annotation:a");
check(
  "the closest range wins: the note on the same words, not the highlight of one word",
  origin(10, 60, [anchor("a", 20, 30, true), anchor("n", 10, 60, false)]),
  "note:n",
);
check(
  "the closest range wins: the annotation on the same words, not the note on the paragraph",
  origin(10, 60, [anchor("n", 0, 400, false), anchor("a", 10, 60, true)]),
  "annotation:a",
);
check(
  "the same range: the annotation before the note, in either order",
  origin(10, 60, [anchor("n", 10, 60, false), anchor("a", 10, 60, true)]) +
    " " +
    origin(10, 60, [anchor("a", 10, 60, true), anchor("n", 10, 60, false)]),
  "annotation:a annotation:a",
);
check(
  "two annotations as close: the one that starts first",
  origin(20, 60, [anchor("b", 30, 60, true), anchor("a", 20, 50, true)]),
  "annotation:a",
);
check("an empty passage", origin(10, 10, [anchor("a", 0, 50, true)]), null);
check("an empty anchor", origin(10, 60, [anchor("a", 20, 20, true)]), null);

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("all passed");
