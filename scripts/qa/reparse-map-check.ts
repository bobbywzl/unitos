// Anchors through a re-parse (lib/reparse/map.ts, SPEC.md §5): the map from
// the old rows to the new rows, and where an anchor stands after it.
// Run: npx tsx scripts/qa/reparse-map-check.ts
import { carriedIds, mapBlocks, movedRows, placeAnchor, type MapRow } from "@/lib/reparse/map";

let failed = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
};

const p = (id: string, text: string, type = "PARAGRAPH"): MapRow => ({ id, type, text });
const box = (x1: number, y1: number, x2: number, y2: number) => ({
  kind: "path",
  points: [
    [x1, y1],
    [x2, y1],
    [x2, y2],
    [x1, y2],
  ],
});
const fig = (id: string, text: string, page?: number, region?: unknown): MapRow => ({ id, type: "FIGURE", text, page, region });

/** Where an anchor on `quote` in old row `id` stands: "newId: words". */
function through(olds: MapRow[], news: MapRow[], id: string, quote?: string): string {
  const row = olds.find((r) => r.id === id) as MapRow;
  const start = quote === undefined ? 0 : row.text.indexOf(quote);
  const end = quote === undefined ? row.text.length : start + quote.length;
  const span = placeAnchor(mapBlocks(olds, news), {
    blockId: id,
    startOffset: start,
    endOffset: end,
    quote: row.text.slice(start, end),
    prefix: row.text.slice(Math.max(0, start - 32), start),
    suffix: row.text.slice(end, end + 32),
  });
  if (!span) return "ORPHANED";
  const to = news.find((r) => r.id === span.blockId) as MapRow;
  return `${to.id}: ${to.text.slice(span.start, span.end)}`;
}

const intro = "Category theory studies objects and the arrows between them, and it does so without looking inside the objects.";
const product = "What this is actually telling us is that in a Cartesian Product, if we have two functions which each go to one factor, there is one function that goes to the product.";
const yoneda = "The Yoneda lemma says that an object is known by the arrows into it, which is why the Hom functor matters so much here.";
const closing = "While the result may seem rather simple, we can use the logic here to define products in a variety of categories.";

// The same parse again.
{
  const olds = [p("a", intro), p("b", product), p("c", yoneda)];
  const news = [p("x", intro), p("y", product), p("z", yoneda)];
  check("the same rows: an anchor keeps its words", through(olds, news, "b", "Cartesian Product"), "y: Cartesian Product");
  check("the same rows: every row keeps its id", [...carriedIds(mapBlocks(olds, news))], [["x", "a"], ["y", "b"], ["z", "c"]]);
}

// Better math in a paragraph.
{
  const before = "Now lets introduce one new function h : Z → X × Y . We can easily construct it so that πX ◦ h = f and πY ◦ h = g holds for both.";
  const after = "Now lets introduce one new function $h : Z \\to X \\times Y$. We can easily construct it so that $\\pi_X \\circ h = f$ and $\\pi_Y \\circ h = g$ holds for both.";
  const olds = [p("a", intro), p("b", before), p("c", yoneda)];
  const news = [p("x", intro), p("y", after), p("z", yoneda)];
  check("better math: words outside the math keep their place", through(olds, news, "b", "easily construct"), "y: easily construct");
  check("better math: an anchor on the math takes the new math whole", through(olds, news, "b", "πX ◦ h = f"), "y: $\\pi_X \\circ h = f$");
  check("better math: an anchor across words and math", through(olds, news, "b", "so that πX ◦ h"), "y: so that $\\pi_X \\circ h = f$");
  check("better math: the row keeps its id", carriedIds(mapBlocks(olds, news)).get("y"), "b");
}

// A formula on its own line, read again.
{
  const olds = [p("a", intro), p("e", "F : Z 7→ {c : Z → X, d : Z → Y }", "EQUATION"), p("c", yoneda)];
  const news = [p("x", intro), p("f", "$F : Z \\mapsto \\{c : Z \\to X, d : Z \\to Y\\}$", "EQUATION"), p("z", yoneda)];
  check("a formula read again: its anchor takes the new formula", through(olds, news, "e"), `f: ${news[1].text}`);
}

// Two paragraphs joined (a page break that cut a paragraph), and one cut in two.
{
  const half1 = "We want to demonstrate that the product has a universal property given by some functor, and it turns out";
  const half2 = "that the functor behaves in the following way when we look at ordered pairs of functions into each factor.";
  const olds = [p("a", intro), p("b1", half1), p("b2", half2), p("c", yoneda)];
  const news = [p("x", intro), p("y", `${half1} ${half2}`), p("z", yoneda)];
  check("two rows joined: an anchor in the first", through(olds, news, "b1", "universal property"), "y: universal property");
  check("two rows joined: an anchor in the second", through(olds, news, "b2", "ordered pairs of functions"), "y: ordered pairs of functions");
  check("one row cut in two: an anchor in the second part", through(news, olds, "y", "ordered pairs of functions"), "b2: ordered pairs of functions");
  check("one row cut in two: an anchor in the first part", through(news, olds, "y", "universal property"), "b1: universal property");
  check("two rows joined: a jotting follows its row", [...movedRows(mapBlocks(olds, news))].filter(([from]) => from.startsWith("b")), [["b1", "y"], ["b2", "y"]]);
}

// A running header that sat inside the words is gone.
{
  const olds = [p("a", intro), p("b", "The Hom functor we need to represent F INTRODUCTION TO CATEGORY THEORY 9 in this case is the one into the product."), p("c", yoneda)];
  const news = [p("x", intro), p("y", "The Hom functor we need to represent F in this case is the one into the product."), p("z", yoneda)];
  check("words removed inside a row: an anchor beside them stays", through(olds, news, "b", "represent F"), "y: represent F");
  check("words removed inside a row: an anchor on them orphans", through(olds, news, "b", "INTRODUCTION TO CATEGORY THEORY 9"), "ORPHANED");
}

// A paragraph the new parse does not have.
{
  const olds = [p("a", intro), p("gone", "This page intentionally left blank for the printed edition of the notes."), p("c", yoneda)];
  const news = [p("x", intro), p("z", yoneda)];
  check("a removed row: its anchor orphans", through(olds, news, "gone", "intentionally left blank"), "ORPHANED");
  check("a removed row: the rows around it keep their anchors", through(olds, news, "c", "Hom functor"), "z: Hom functor");
}

// Two images drawn as one figure (the same page, the new box over both).
{
  const olds = [p("a", intro), fig("f1", "", 3, box(20, 30, 80, 40)), fig("f2", "", 3, box(20, 41, 80, 52)), p("c", yoneda)];
  const news = [p("x", intro), fig("g", "", 3, box(18, 29, 82, 53)), p("z", yoneda)];
  check("two images joined into one figure: the first", through(olds, news, "f1"), "g: ");
  check("two images joined into one figure: the second", through(olds, news, "f2"), "g: ");
  check("a figure never keeps its id", carriedIds(mapBlocks(olds, news)).has("g"), false);
}

// The same, with no regions (a web page): the place between the same rows.
{
  const olds = [p("a", intro), fig("f1", ""), fig("f2", "Figure 1. A product."), p("c", yoneda)];
  const news = [p("x", intro), fig("g", "Figure 1: A product diagram."), p("z", yoneda)];
  check("two images joined, no regions: the first", through(olds, news, "f1"), "g: Figure 1: A product diagram.");
  check("two images joined, no regions: the second", through(olds, news, "f2"), "g: Figure 1: A product diagram.");
}

// One figure drawn as two.
{
  const olds = [p("a", intro), fig("f", "Figure 2. Left and right.", 5, box(10, 20, 90, 60)), p("c", yoneda)];
  const news = [p("x", intro), fig("g1", "", 5, box(10, 20, 48, 60)), fig("g2", "Figure 2. Left and right.", 5, box(52, 20, 90, 60)), p("z", yoneda)];
  check("one figure cut in two: the anchor goes to the part with its caption", through(olds, news, "f"), "g2: Figure 2. Left and right.");
}

// Figures with the same caption keep their order.
{
  const olds = [fig("f1", "Figure"), p("a", intro), fig("f2", "Figure"), p("c", yoneda)];
  const news = [fig("g1", "Figure"), p("x", intro), fig("g2", "Figure"), p("z", yoneda)];
  check("two figures with one caption: the second stays the second", through(olds, news, "f2"), "g2: Figure");
}

// A diagram read as loose labels before, a figure now.
{
  const olds = [p("a", intro), p("l1", "Z"), p("l2", "X × Y"), p("l3", "X Y"), p("c", yoneda)];
  const news = [p("x", intro), fig("g", "", 2, box(30, 30, 70, 50)), p("z", yoneda)];
  check("labels that became a figure: the anchor takes the figure", through(olds, news, "l2", "X × Y"), "g: ");
}

// A figure read as a table now.
{
  const olds = [p("a", intro), fig("f", "Table 1. Results."), p("c", yoneda)];
  const news = [p("x", intro), p("t", "Model\tScore\nA\t1\nB\t2", "TABLE"), p("z", yoneda)];
  check("a figure read as a table: the anchor takes the table", through(olds, news, "f"), `t: ${news[1].text}`);
}

// A heading read as a paragraph keeps its id and its anchors.
{
  const olds = [p("h", "2. The Yoneda Lemma", "PARAGRAPH"), p("a", intro)];
  const news = [p("k", "2. The Yoneda Lemma", "HEADING"), p("x", intro)];
  check("a row of another type: the anchor stays", through(olds, news, "h", "Yoneda"), "k: Yoneda");
  check("a row of another type: the id stays", carriedIds(mapBlocks(olds, news)).get("k"), "h");
}

// Two columns read in another order.
{
  const olds = [p("a", intro), p("b", product), p("c", yoneda), p("d", closing)];
  const news = [p("x", intro), p("z", yoneda), p("y", product.replace("actually telling", "really telling")), p("w", closing)];
  check("a row that moved: its anchor moves with it", through(olds, news, "b", "Cartesian Product"), "y: Cartesian Product");
  check("a row that moved: the rows it passed keep theirs", through(olds, news, "c", "Hom functor"), "z: Hom functor");
}

// The same sentence twice: each anchor stays on its own.
{
  const olds = [p("p1", "Proof."), p("a", intro), p("p2", "Proof."), p("c", yoneda.replace("known", "knowm"))];
  const news = [p("q1", "Proof."), p("x", intro), p("q2", "Proof."), p("z", yoneda)];
  check("the same words twice: the second stays the second", through(olds, news, "p2", "Proof"), "q2: Proof");
  check("a typo read right: the anchor on it follows", through(olds, news, "c", "is knowm by"), "z: is known by");
}

// Garbled words read right: nothing shared, the same place.
{
  const olds = [p("a", intro), p("b", "Nat Hom Z X Y F F Z ∼"), p("c", yoneda)];
  const news = [p("x", intro), p("y", "$\\mathrm{Nat}(\\mathrm{Hom}(Z, X \\times Y), F) \\cong F(Z)$", "EQUATION"), p("z", yoneda)];
  check("garbled words read as a formula: the anchor takes the formula", through(olds, news, "b", "Hom Z X"), `y: ${news[1].text}`);
}

// Chinese text.
{
  const olds = [p("a", "范畴论研究对象以及对象之间的箭头，而不看对象的内部。"), p("b", "米田引理说：一个对象由指向它的箭头决定，所以Hom函子很重要")];
  const news = [p("x", "范畴论研究对象以及对象之间的箭头，而不看对象的内部。"), p("y", "米田引理说：一个对象由指向它的箭头决定，所以 $\\mathrm{Hom}$ 函子很重要。")];
  check("Chinese text with new math: the anchor keeps its words", through(olds, news, "b", "由指向它的箭头决定"), "y: 由指向它的箭头决定");
}

// A long document: every row changed a little, one anchor per row.
{
  const olds: MapRow[] = [];
  const news: MapRow[] = [];
  for (let i = 0; i < 3000; i++) {
    const text = `Paragraph ${i} states claim number ${i * 7} about topic ${i % 13} and gives the reason for row ${i}.`;
    olds.push(p(`o${i}`, text));
    news.push(p(`n${i}`, i % 3 === 0 ? text.replace("states claim", "states the claim") : text));
  }
  const started = Date.now();
  const map = mapBlocks(olds, news);
  const ms = Date.now() - started;
  let kept = 0;
  for (let i = 0; i < 3000; i++) {
    const quote = `reason for row ${i}`;
    const start = olds[i].text.indexOf(quote);
    const span = placeAnchor(map, { blockId: `o${i}`, startOffset: start, endOffset: start + quote.length, quote, prefix: "", suffix: "" });
    if (span && span.blockId === `n${i}` && news[i].text.slice(span.start, span.end) === quote) kept++;
  }
  check("3,000 rows, a third changed: every anchor on its row", kept, 3000);
  check("3,000 rows: under two seconds", ms < 2000, true);
}

console.log(failed === 0 ? "\nAll passed." : `\n${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
