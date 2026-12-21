// Links that start on a note's card (SPEC.md §13): the link button at the
// card's top left corner, Link over words selected inside a note, the Link
// activated banner, Link here on another note, and the note's links row.
// Run: node scripts/qa/ui-note-links.mjs <project> <document> <outDir>
// The project needs notes titled Rates and housing, Supply lag (both written
// in <document>), and Project idea (in no document), all ACCEPTED.
import { chromium } from "playwright-core";

const [project, doc, out = "/tmp/shots"] = process.argv.slice(2);
const base = process.env.QA_BASE ?? "http://localhost:3111";
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
if (process.env.QA_DARK) await page.addInitScript(() => localStorage.setItem("theme", "dark"));
let failed = 0;
const check = (name, ok) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};
const shot = (name) => page.screenshot({ path: `${out}/${name}${process.env.QA_DARK ? "-dark" : ""}.png` });
// A note's card by its title, then by its id: an open note's title is in a field.
const ids = {};
const card = (title) =>
  ids[title] ? page.locator(`[data-note-id="${ids[title]}"]:visible`).first() : page.locator("[data-note-id]:visible", { hasText: title }).first();
const keep = async (title) => (ids[title] = await card(title).getAttribute("data-note-id"));

await page.goto(`${base}/n/${project}?doc=${doc}`, { waitUntil: "networkidle" });
if ((await card("Rates and housing").count()) === 0) await page.locator('button[data-track="notes"]').first().click();
await card("Rates and housing").waitFor();
for (const title of ["Rates and housing", "Supply lag", "Project idea"]) await keep(title);

// 1. The link button shows on hover, at the top left corner.
const a = card("Rates and housing");
const button = a.locator("[data-note-link]");
check("link button hidden at rest", (await button.evaluate((el) => getComputedStyle(el).opacity)) === "0");
await a.hover();
await page.waitForTimeout(250);
check("link button shows on hover", (await button.evaluate((el) => getComputedStyle(el).opacity)) === "1");
const [cb, bb] = [await a.boundingBox(), await button.boundingBox()];
check("link button at the top left corner", Math.abs(bb.x - cb.x) < 2 && Math.abs(bb.y - cb.y) < 2);
await shot("1-link-button-on-hover");

// 2. A press: Link activated, and every other note carries Link here.
await button.click();
await page.locator("[data-link-banner]").waitFor();
check("banner says Link activated", (await page.locator("[data-link-banner]").innerText()).includes("Link activated"));
check("other note carries Link here", (await card("Supply lag").locator("[data-link-here]").count()) === 1);
check("the note itself carries none", (await a.locator("[data-link-here]").count()) === 0);
await shot("2-link-activated");

// 3. Link here on another note makes the link; both notes list it.
await card("Supply lag").locator("[data-link-here]").click();
await card("Supply lag").locator("[data-link-here-done]").waitFor();
await shot("3-linked");
await page.waitForTimeout(1500);
check("banner gone", (await page.locator("[data-link-banner]").count()) === 0);
await a.locator('[data-track="note-collapse"]').first().click();
await a.locator("[data-note-links]").waitFor();
check("the note lists its link", (await a.locator("[data-note-links]").innerText()).includes("New homes take two years"));
await shot("4-note-lists-link");

// 4. A click on the row opens the other note.
await a.locator('[data-track="note-link-open"]').first().click();
await page.waitForTimeout(800);
check("other note opened", (await card("Supply lag").locator("[data-note-links]").count()) === 1);
check("other note lists the link back", (await card("Supply lag").locator("[data-note-links]").innerText()).includes("Higher rates slow housing"));
await shot("5-other-note-open");

// 5. Words selected inside a note: Link over the selection.
const b = card("Supply lag");
await b.evaluate((el) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const at = node.textContent.indexOf("two years");
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + "two years".length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return;
  }
});
await page.locator("[data-note-selection-link]").waitFor();
await page.waitForTimeout(2200);
await shot("6-link-over-selected-words");
await page.locator("[data-note-selection-link]").click();
await page.locator("[data-link-banner]").waitFor();
check("selection: banner says Link activated", (await page.locator("[data-link-banner]").innerText()).includes("Link activated"));

// 6. The other end is a note in no document.
await card("Project idea").locator("[data-link-here]").click();
await card("Project idea").locator("[data-link-here-done]").waitFor();
await page.waitForTimeout(1500);
await shot("7-linked-from-selected-words");

// 7. The notes full page: Link activated at the foot, Link here on a tile.
await page.goto(`${base}/n/${project}/notes?doc=${doc}`, { waitUntil: "networkidle" });
await page.evaluate((project) => {
  sessionStorage.setItem(
    "unitos-pending-link",
    JSON.stringify({ notebookId: project, fromDocumentId: "", noteId: "x", fromNote: true, anchor: { blockId: "", startOffset: 0, endOffset: 0, quotedText: "Rates and housing", prefix: "", suffix: "" } }),
  );
  window.dispatchEvent(new CustomEvent("dissect:pending-link"));
}, project);
await page.locator("[data-pending-link-bar] [data-link-activated]").waitFor();
check("notes full page: Link activated", true);
await shot("8-notes-page-link-activated");
await page.evaluate(() => sessionStorage.removeItem("unitos-pending-link"));

await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
