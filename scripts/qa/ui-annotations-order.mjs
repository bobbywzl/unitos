// Annotations list in the document's order (SPEC.md §6). Makes annotations
// out of order on a seeded document, then checks the Annotations tab (in
// order, by type) and the annotations full page (by document, by type).
// Usage: node scripts/qa/ui-annotations-order.mjs <notebookId> <documentId> <outDir>
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const [NB, DOC, OUT] = process.argv.slice(2);
const BASE = process.env.QA_BASE ?? "http://localhost:3111";

const db = new PrismaClient();
const blocks = await db.block.findMany({ where: { documentId: DOC }, orderBy: { order: "asc" }, select: { id: true, text: true } });
await db.$disconnect();

// [block index, start, length, comment or null (a highlight)], in the order made.
const made = [
  [6, 0, 24, "Comment on block 6"],
  [1, 30, 20, null],
  [4, 0, 16, "Comment on block 4"],
  [3, 40, 18, null],
  [3, 0, 22, "Comment on block 3, first words"],
  [1, 0, 14, "Comment on block 1, first words"],
];
const ids = [];
for (const [i, start, length, comment] of made) {
  const text = blocks[i].text;
  const res = await fetch(`${BASE}/api/annotations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      notebookId: NB,
      documentId: DOC,
      anchor: {
        blockId: blocks[i].id,
        startOffset: start,
        endOffset: start + length,
        quotedText: text.slice(start, start + length),
        prefix: text.slice(Math.max(0, start - 32), start),
        suffix: text.slice(start + length, start + length + 32),
      },
      ...(comment ? { comment } : { color: "gold" }),
    }),
  });
  if (!res.ok) throw new Error(`annotation ${i}: ${res.status} ${await res.text()}`);
  const body = await res.json();
  ids.push(body.note?.id ?? body.noteId ?? body.id);
}
if (ids.some((id) => typeof id !== "string")) throw new Error("no id in the answer");
// The order the anchors stand in: block, then offset.
const rows = made.map((m, n) => ({ id: ids[n], block: m[0], at: m[1], highlight: m[3] === null }));
rows.sort((a, b) => a.block - b.block || a.at - b.at);
const want = rows.map((r) => r.id);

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
    localStorage.setItem(`unitos-annotations-view:${location.pathname.split("/")[2]}`, JSON.stringify({ view: "expanded", exceptions: [] }));
  }, dark);
  const page = await context.newPage();
  const tag = dark ? "-dark" : "";
  await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120_000 });
  if (dark) await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.locator('[data-track="annotations"]').first().click();
  await page.waitForSelector("[data-list-by]");
  const quotes = () =>
    page.evaluate(() => [...document.querySelectorAll("[data-annotation-kind][data-annotation-id]")].map((c) => c.getAttribute("data-annotation-id")));
  const order = async () => {
    const cards = await quotes();
    return cards;
  };
  await page.screenshot({ path: `${OUT}/1-tab-in-order${tag}.png` });
  const inOrder = await order();
  if (!dark) check("tab, in order: the cards follow the document", inOrder, want);
  await page.locator("[data-list-by]").click();
  await page.waitForSelector('[data-list-by="type"]');
  await page.screenshot({ path: `${OUT}/2-tab-by-type${tag}.png` });
  const byType = await order();
  if (!dark) {
    const highlights = rows.filter((r) => r.highlight).map((r) => r.id);
    const comments = rows.filter((r) => !r.highlight).map((r) => r.id);
    check("tab, by type: highlights then comments, each in the document's order", byType, [...highlights, ...comments]);
    await page.reload({ waitUntil: "networkidle" });
    await page.locator('[data-track="annotations"]').first().click();
    check("tab: the choice is kept after a reload", await page.locator("[data-list-by]").getAttribute("data-list-by"), "type");
  }
  await page.goto(`${BASE}/n/${NB}/annotations?scope=article&doc=${DOC}`, { waitUntil: "networkidle", timeout: 120_000 });
  if (dark) await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.waitForSelector("[data-annotation-box]");
  await page.screenshot({ path: `${OUT}/3-full-page-by-document${tag}.png` });
  if (!dark) {
    const boxes = await page.evaluate(() => [...document.querySelectorAll("[data-annotation-box]")].map((b) => b.getAttribute("data-annotation-box")));
    check("full page: one box, the document's", boxes.length === 1 && !["highlight", "comment"].includes(boxes[0]), true);
    const tiles = await page.evaluate(() => [...document.querySelectorAll("[data-annotation-box] [data-annotation-tile]")].map((x) => x.getAttribute("data-annotation-tile")));
    check("full page, by document: the tiles follow the document", tiles, want);
  }
  await page.locator('[data-track="annotations-sort:type"]').click();
  await page.waitForSelector('[data-annotation-box="highlight"]');
  await page.screenshot({ path: `${OUT}/4-full-page-by-type${tag}.png` });
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
