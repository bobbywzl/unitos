// The annotations full page's search (SPEC.md §6). Makes comments and
// highlights on two seeded documents, then checks the page: no switches, the
// search keeps the tiles that hold every word typed, each in its document's
// box, the matched words lit.
// Usage: node scripts/qa/ui-annotations-page-search.mjs <notebookId> <documentIdA> <documentIdB> <outDir>
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const [NB, DOC_A, DOC_B, OUT] = process.argv.slice(2);
const BASE = process.env.QA_BASE ?? "http://localhost:3111";

const db = new PrismaClient();
const blocksOf = (documentId) =>
  db.block.findMany({ where: { documentId }, orderBy: { order: "asc" }, select: { id: true, text: true } });
const blocks = { [DOC_A]: await blocksOf(DOC_A), [DOC_B]: await blocksOf(DOC_B) };
await db.$disconnect();

// [name, document, block index, comment or null (a highlight)].
const made = [
  ["a1", DOC_A, 1, "Zebra margin rises with scale"],
  ["a2", DOC_A, 2, "The margin falls here"],
  ["a3", DOC_A, 3, null],
  ["a4", DOC_A, 4, "Unrelated remark about pricing"],
  ["b1", DOC_B, 1, "Scale lifts the ZEBRA margin again"],
  ["b2", DOC_B, 2, "Zebras only"],
  ["b3", DOC_B, 3, "Nothing to find"],
];
const id = {};
for (const [name, documentId, i, comment] of made) {
  const text = blocks[documentId][i].text;
  const length = Math.min(24, text.length);
  const res = await fetch(`${BASE}/api/annotations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      notebookId: NB,
      documentId,
      anchor: {
        blockId: blocks[documentId][i].id,
        startOffset: 0,
        endOffset: length,
        quotedText: text.slice(0, length),
        prefix: "",
        suffix: text.slice(length, length + 32),
      },
      ...(comment ? { comment } : { color: "gold" }),
    }),
  });
  if (!res.ok) throw new Error(`annotation ${name}: ${res.status} ${await res.text()}`);
  const body = await res.json();
  id[name] = body.note?.id ?? body.noteId ?? body.id;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
let failed = false;
const check = (name, got, expected) => {
  const ok = JSON.stringify(got) === JSON.stringify(expected);
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok) console.log("  got ", got, "\n  want", expected);
};

for (const dark of [false, true]) {
  const context = await browser.newContext({ viewport: { width: 1430, height: 900 } });
  await context.addInitScript((d) => {
    if (d) localStorage.setItem("theme", "dark");
    // A browser that kept By type: the page still opens one box per document.
    localStorage.setItem("unitos-annotations-sort", "type");
  }, dark);
  const page = await context.newPage();
  const tag = dark ? "-dark" : "";
  // An old link with a scope still opens the project.
  await page.goto(`${BASE}/n/${NB}/annotations?scope=all&doc=${DOC_A}`, { waitUntil: "networkidle", timeout: 120_000 });
  if (dark) await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.waitForSelector("[data-annotation-box]");
  const inBox = (documentId) =>
    page.evaluate(
      (key) => [...document.querySelectorAll(`[data-annotation-box="${key}"] [data-annotation-tile]`)].map((x) => x.getAttribute("data-annotation-tile")),
      `${NB}:${documentId}`,
    );
  const mine = (ids, names) => names.filter((n) => ids.includes(id[n]));
  const all = ["a1", "a2", "a3", "a4", "b1", "b2", "b3"];
  const search = page.locator("[data-annotation-search]");
  const shown = async () => [...mine(await inBox(DOC_A), all), ...mine(await inBox(DOC_B), all)];
  await page.screenshot({ path: `${OUT}/1-no-search${tag}.png` });
  if (!dark) {
    check("no scope switch, no sort switch", await page.locator("[data-annotation-scope], [data-annotation-sort]").count(), 0);
    check("no search: every annotation, each in its document's box", await shown(), all);
  }
  await search.fill("zebra");
  await page.screenshot({ path: `${OUT}/2-one-word${tag}.png` });
  if (!dark) {
    check("one word, any case", await shown(), ["a1", "b1", "b2"]);
    check("the matched words are lit", await page.locator(`[data-annotation-tile="${id.b1}"] mark.search-hit`).allTextContents(), ["ZEBRA"]);
    check("the count is the matches", (await page.locator("[data-annotation-count]").textContent()).trim(), String((await page.locator("[data-annotation-tile]").count())));
  }
  await search.fill("margin  zebra");
  await page.screenshot({ path: `${OUT}/3-two-words${tag}.png` });
  if (!dark) {
    check("two words, any order: both must be in the annotation", await shown(), ["a1", "b1"]);
    const quote = blocks[DOC_A][3].text.slice(0, 24);
    await search.fill(quote.slice(4, 16));
    check("a highlight matches by its words", (await shown()).includes("a3"), true);
    await search.fill(`#${id.a4.slice(-6)}`);
    check("# finds by id", await shown(), ["a4"]);
    await search.fill("qqqzzz");
    check("no match says so", await page.locator("[data-annotation-none]").count(), 1);
    await page.screenshot({ path: `${OUT}/4-no-match.png` });
    await search.fill("zebra");
    await page.locator(`[data-annotation-tile="${id.a1}"]`).click();
    await page.waitForSelector("[data-annotation-open]");
    check("the open card lights the word", (await page.locator("[data-annotation-open] .search-hit").count()) > 0, true);
    await page.screenshot({ path: `${OUT}/5-open-card.png` });
    await page.mouse.click(5, 5);
    await search.press("Escape");
    check("Escape clears the search", await shown(), all);
  }
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
