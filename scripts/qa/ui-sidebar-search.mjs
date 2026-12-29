// The sidebar's search (SPEC.md §6): the Annotations tab filters by plain
// text, lights the match, and shares its words with the Notes tab.
// Usage: node scripts/qa/ui-sidebar-search.mjs <notebookId> <documentId> <outDir>
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const [NB, DOC, OUT] = process.argv.slice(2);
const BASE = process.env.QA_BASE ?? "http://localhost:3111";

const db = new PrismaClient();
const blocks = await db.block.findMany({ where: { documentId: DOC }, orderBy: { order: "asc" }, select: { id: true, text: true } });
const section = await db.section.findFirst({ where: { notebookId: NB }, select: { id: true } });
await db.$disconnect();

// [block index, start, length, comment or null (a highlight)].
const made = [
  [1, 0, 14, "Zebra pricing looks too low here"],
  [3, 0, 22, "Compare with the **zebra** forecast of last year"],
  [4, 0, 16, "Nothing about the animal"],
  [6, 0, 24, null],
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
const noteRes = await fetch(`${BASE}/api/notes`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  // In the open document: the Notes tab lists This document by default.
  body: JSON.stringify({ sectionId: section.id, documentId: DOC, content: "The zebra note of the search check" }),
});
if (!noteRes.ok) throw new Error(`note: ${noteRes.status} ${await noteRes.text()}`);
const highlightWords = blocks[6].text.slice(0, 24);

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
  }, dark);
  const page = await context.newPage();
  const tag = dark ? "-dark" : "";
  await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120_000 });
  if (dark) await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.locator('[data-track="annotations"]').first().click();
  const field = page.getByPlaceholder("Search annotations");
  await field.waitFor();
  const cards = () =>
    page.evaluate(() => [...document.querySelectorAll("[data-annotation-kind][data-annotation-id]")].map((c) => c.getAttribute("data-annotation-id")));
  const mine = async () => (await cards()).filter((id) => ids.includes(id));
  await page.screenshot({ path: `${OUT}/1-annotations-tab${tag}.png` });
  if (!dark) check("no search: every annotation lists", (await mine()).length, 4);

  await field.fill("ZEBRA");
  await page.waitForFunction(() => document.querySelectorAll(".search-hit").length > 0);
  await page.screenshot({ path: `${OUT}/2-annotations-search${tag}.png` });
  if (!dark) {
    check("search: the two comments that hold the word, any case", (await mine()).sort(), [ids[0], ids[1]].sort());
    const lit = await page.evaluate(() => [...document.querySelectorAll("[data-annotation-id] .search-hit")].map((m) => m.textContent.toLowerCase()));
    check("search: the match is lit on each row", lit, ["zebra", "zebra"]);
    // An open card lights the match in its body.
    await page.locator(`[data-annotation-id="${ids[1]}"] [data-track="annotation-collapse"]`).first().click();
    await page.waitForSelector(`[data-annotation-id="${ids[1]}"] .search-hit`);
    await page.screenshot({ path: `${OUT}/3-annotations-search-open-card.png` });
    await page.locator(`[data-annotation-id="${ids[1]}"] [data-track="annotation-collapse"]`).first().click();

    await field.fill(highlightWords.slice(4, 16));
    await page.waitForFunction((n) => document.querySelectorAll("[data-annotation-id]").length <= n, 3);
    check("search: a highlight is found by its words", (await mine()).includes(ids[3]), true);

    await field.fill("qqqxyz");
    await page.getByText("No annotations match “qqqxyz”.").waitFor();
    check("search: nothing found says so", (await cards()).length, 0);
    await page.screenshot({ path: `${OUT}/4-annotations-no-match.png` });

    await field.fill("zebra");
  }
  // The Notes tab holds the same words.
  await page.locator('[data-track="notes"]').first().click();
  const notesField = page.getByPlaceholder("Search notes");
  await notesField.waitFor();
  if (!dark) check("Notes tab: the same words in its search", await notesField.inputValue(), "zebra");
  await page.getByText("note of the search check").first().waitFor();
  await page.screenshot({ path: `${OUT}/5-notes-tab-same-search${tag}.png` });
  if (!dark) {
    await notesField.press("Escape");
    await page.locator('[data-track="annotations"]').first().click();
    await field.waitFor();
    check("Escape clears the search in both tabs", await field.inputValue(), "");
    check("cleared: every annotation lists again", (await mine()).length, 4);
  }
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
