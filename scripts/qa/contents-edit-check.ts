// The reader's edits of the contents (SPEC.md §26): the X, the reader's own
// part, Generate contents after them, and the carry onto a re-parse's blocks.
// Rows stored before the flags existed read as before.
//   npx tsx --tsconfig tsconfig.json scripts/qa/contents-edit-check.ts
import { carryContents, contentsEntries, contentsGenerated, contentsList, editContents, partTitleFrom } from "@/lib/contents";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
}

const block = (id: string, type: string, text: string, order: number, html: string | null = null) => ({ id, type, text, order, html });
const blocks = [
  block("t", "HEADING", "The title", 0, "<h1>The title</h1>"),
  block("a", "HEADING", "One", 1, "<h2>One</h2>"),
  block("p1", "PARAGRAPH", "First words of the first paragraph go on for a while here", 2),
  block("b", "HEADING", "Two", 3, "<h2>Two</h2>"),
  block("p2", "PARAGRAPH", "Second paragraph", 4),
  block("c", "HEADING", "Three", 5, "<h2>Three</h2>"),
];
const titles = (contents: unknown) => contentsList(contents, blocks, "The title").parts.map((p) => p.title);

// Nothing stored: the headings.
check("nothing stored lists the headings", titles(null), ["One", "Two", "Three"]);
check("nothing stored is the fallback", contentsList(null, blocks, "The title").fallback, true);

// Rows stored before the flags existed.
const old = [
  { title: "Part A", blockId: "a", level: 1 },
  { title: "Part B", blockId: "p2", level: 2 },
];
check("old rows list as stored", titles(old), ["Part A", "Part B"]);
check("old rows are AI-written", contentsGenerated(old), true);
check("old rows read as entries", contentsEntries(old), old);

// The X on a heading, with nothing stored.
let rows = editContents(null, { remove: "b" });
check("a removed heading leaves the list", titles(rows), ["One", "Three"]);
check("the removed block is named", contentsList(rows, blocks).removed, ["b"]);
check("a removed row is no entry", contentsEntries(rows), []);
check("the list is still the fallback", contentsList(rows, blocks).fallback, true);

// The reader's own part among the headings.
rows = editContents(rows, { set: { blockId: "p1", title: "Mine", level: 1 } });
check("the reader's part lists in reading order", titles(rows), ["One", "Mine", "Three"]);
check("the reader's part is not AI-written", contentsGenerated(rows), false);

// Undo of the X.
const back = editContents(rows, { set: { blockId: "b", title: "Two", level: 1 } });
check("Undo puts the part back", titles(back), ["One", "Mine", "Two", "Three"]);
check("Undo clears the removed row", contentsList(back, blocks).removed, []);

// A new title for an AI-written part; the X on an AI-written part.
let ai = editContents(old, { set: { blockId: "p2", title: "Renamed", level: 2 } });
check("a new title replaces the old", titles(ai), ["Part A", "Renamed"]);
ai = editContents(ai, { remove: "a" });
check("an AI-written part leaves the list", titles(ai), ["Renamed"]);
check("its row is kept as removed", ai.filter((r) => r.removed).map((r) => [r.blockId, r.title]), [["a", "Part A"]]);
ai = editContents(ai, { remove: "p2" });
check("with every AI-written part removed the headings do not come back", titles(ai), []);
check("Undo puts an AI-written part back as AI-written", editContents(ai, { set: { blockId: "a", title: "Part A", level: 1 } }).find((r) => r.blockId === "a"), { title: "Part A", blockId: "a", level: 1 });

// The carry onto a re-parse's blocks keeps the flags.
const newBlocks = blocks.map((b) => ({ id: `n-${b.id}`, text: b.text }));
check(
  "the carry keeps the reader's part and the removed row",
  carryContents(rows, blocks, newBlocks),
  [
    { title: "Mine", blockId: "n-p1", level: 1, own: true },
    { title: "", blockId: "n-b", level: 1, own: true, removed: true },
  ],
);
check("the carry of old rows is as before", carryContents(old, blocks, newBlocks), [
  { title: "Part A", blockId: "n-a", level: 1 },
  { title: "Part B", blockId: "n-p2", level: 2 },
]);
// Too few AI-written parts carry: they clear, the reader's rows stay.
const mixed = [...old, { title: "Gone", blockId: "x", level: 1 }, { title: "Gone too", blockId: "y", level: 1 }, { title: "Gone three", blockId: "z", level: 1 }, ...rows];
const oldWithGone = [...blocks, { id: "x", text: "x gone" }, { id: "y", text: "y gone" }, { id: "z", text: "z gone" }];
check(
  "the reader's rows carry when the AI-written parts do not",
  carryContents(mixed, oldWithGone, newBlocks).map((r) => r.title),
  ["Mine", ""],
);

check("a part with no title takes the block's first words", partTitleFrom(blocks[2].text), "First words of the first paragraph go on…");
check("a short block is its own title", partTitleFrom("Second paragraph"), "Second paragraph");

console.log(failed === 0 ? "\nall checks pass" : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
