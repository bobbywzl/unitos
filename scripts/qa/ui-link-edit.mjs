// Edit a link's description and quote (SPEC.md §13), in a real browser:
// a recommended link's description changes before Accept, in the
// Recommended links list and in the links panel; a click on a link's words
// in a document opens the link card, where the quote grows, shrinks, and
// is selected again, in the block reader and in the page editor.
//
//   node scripts/qa/ui-link-edit.mjs '<json of seed-link-arrival.mjs>' [outDir]
//
// The app runs on :3111 with sign-in off. Run on a fresh seed.
import { chromium } from "playwright-core";

const [SEED, OUT = "scripts/qa/out"] = process.argv.slice(2);
if (!SEED) {
  console.error("usage: node scripts/qa/ui-link-edit.mjs '<seed json>' [outDir]");
  process.exit(2);
}
const seed = JSON.parse(SEED);
const BASE = process.env.QA_BASE ?? "http://localhost:3111";
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const open = (doc) => page.goto(`${BASE}/n/${seed.notebookId}?doc=${doc}`, { waitUntil: "networkidle", timeout: 120_000 });
// The graph stays open across a page load: press its button only when it is closed.
const graph = async () => {
  await page.waitForTimeout(800);
  if (!(await page.locator(".react-flow__pane").count())) await page.locator('[data-track="graph"]').first().click();
  await page.locator(".react-flow__pane").waitFor();
};
const closeGraph = async () => {
  await page.waitForTimeout(800);
  if (await page.locator(".react-flow__pane").count()) await page.getByRole("button", { name: "Back" }).first().click();
  await page.locator(".react-flow__pane").waitFor({ state: "detached" });
};
const shot = async (name) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};

// 1. The Recommended links list: type a description, reload, Accept.
await open(seed.fromDocumentId);
await graph();
await page.locator('[data-track="graph-recommended-links"]').click();
let row = page.locator(`[data-link-row="${seed.linkId}"]`);
await row.locator('[data-track="graph-link-expand"]').click();
let box = row.locator("[data-link-description]");
check("list: a recommended link has a description box", (await box.count()) === 1);
check("list: the box holds the AI's description", (await box.inputValue()) === "Both passages balance users with advertisers.");
await box.fill("Google puts users first, then advertisers.");
await shot("1-recommended-description-edited");
// The draft lives through a reload.
await page.reload({ waitUntil: "networkidle" });
await graph();
if (!(await page.locator(`[data-link-row="${seed.linkId}"]`).count())) await page.locator('[data-track="graph-recommended-links"]').click();
row = page.locator(`[data-link-row="${seed.linkId}"]`);
check("list: the closed row shows the typed description after a reload", (await row.innerText()).includes("Google puts users first, then advertisers."));
await row.locator('[data-track="link-accept"]').click();
await page.waitForFunction((id) => !document.querySelector(`[data-link-row="${id}"]`), seed.linkId, { timeout: 30_000 });
check("list: the accepted link left the list", true);

// 2. The links panel: the page editor's link, description typed, Accept.
await open(seed.pageDocumentId);
await graph();
await page.locator(`[data-graph-node="${seed.pageDocumentId}"]`).first().click();
row = page.locator(`[data-link-panel] [data-link-row="${seed.pageLinkId}"]`);
await row.locator('[data-track="graph-link-expand"]').click();
box = row.locator("[data-link-description]");
check("panel: a recommended link has a description box", (await box.count()) === 1);
await box.fill("Control stays with the user in both.");
await shot("2-panel-description-edited");
await row.locator('[data-track="link-accept"]').click();
await page.waitForFunction(
  (id) => document.querySelector(`[data-link-panel] [data-link-row="${id}"]`)?.closest("section")?.querySelector('[data-link-list="links"]'),
  seed.pageLinkId,
  { timeout: 30_000 },
);
row = page.locator(`[data-link-panel] [data-link-row="${seed.pageLinkId}"]`);
check("panel: the accepted link carries the typed description", (await row.locator("[data-link-description]").inputValue()) === "Control stays with the user in both.");
await shot("3-panel-accepted");

// 3. The block reader: a click on the link's words opens the link card.
const card = page.locator('[data-side-card="link"]');
const quote = () => card.locator('[data-link-card-quote="here"]').innerText();
const markText = (id) =>
  page.evaluate((id) => [...document.querySelectorAll(`[data-link-id="${id}"]`)].filter((el) => !el.closest("[data-anchor-skip]") && !el.matches("button")).map((el) => el.textContent).join(""), id);
for (const [name, doc, linkId, first, description] of [
  ["reader", seed.fromDocumentId, seed.linkId, seed.fromQuote, "Google puts users first, then advertisers."],
  ["page editor", seed.pageDocumentId, seed.pageLinkId, seed.pageQuote, "Control stays with the user in both."],
]) {
  await open(doc);
  await closeGraph();
  const mark = page.locator(`.link-mark[data-link-id="${linkId}"]`).first();
  await mark.scrollIntoViewIfNeeded();
  await mark.click();
  await card.waitFor({ timeout: 15_000 });
  check(`${name}: a click on the link's words opens the link card`, true);
  check(`${name}: the card holds the description`, (await card.locator("textarea").inputValue()) === description);
  check(`${name}: the card shows this end's quote`, (await quote()) === first, await quote());
  await shot(`${name === "reader" ? 4 : 7}-${name.replace(" ", "-")}-link-card`);
  // A word less at the end, then a word more at the start.
  await card.locator('[data-link-card-step="end:-1"]').click();
  await page.waitForFunction((q) => document.querySelector('[data-link-card-quote="here"]')?.textContent !== q, first);
  const shorter = await quote();
  check(`${name}: − at the end drops the last word`, first.startsWith(shorter) && shorter.length < first.length, shorter);
  await card.locator('[data-link-card-step="start:1"]').click();
  await page.waitForFunction((q) => document.querySelector('[data-link-card-quote="here"]')?.textContent !== q, shorter);
  const longer = await quote();
  check(`${name}: + at the start takes the word before in`, longer.endsWith(shorter) && longer.length > shorter.length, longer);
  await page.waitForFunction(
    ([id, q]) => [...document.querySelectorAll(`.link-mark[data-link-id="${id}"]`)].map((el) => el.textContent).join("") === q,
    [linkId, longer],
    { timeout: 30_000 },
  ).then(() => check(`${name}: the mark in the text follows the quote`, true), async () => check(`${name}: the mark in the text follows the quote`, false, await markText(linkId)));
  await shot(`${name === "reader" ? 5 : 8}-${name.replace(" ", "-")}-quote-changed`);
  // The description changes on the card.
  await card.locator("textarea").fill(`${description} Edited.`);
  await card.locator('[data-track="link-card-save"]').click();
  await card.waitFor({ state: "detached", timeout: 15_000 });
  await mark.click();
  await card.waitFor();
  check(`${name}: the saved description is on the card again`, (await card.locator("textarea").inputValue()) === `${description} Edited.`);
  // Select: other words become the quote.
  await card.locator("[data-link-card-select]").click();
  check(`${name}: Select shows the banner`, (await page.locator("[data-link-pick]").count()) === 1);
  if (name === "reader") await shot("6-reader-select-banner");
  const target = page.locator(name === "reader" ? "[data-block-id]" : ".ProseMirror p").filter({ hasText: "paragraph 5:" }).first();
  await target.scrollIntoViewIfNeeded();
  const boxRect = await target.boundingBox();
  await page.mouse.move(boxRect.x + 4, boxRect.y + 10);
  await page.mouse.down();
  await page.mouse.move(boxRect.x + 260, boxRect.y + 10, { steps: 8 });
  await page.mouse.up();
  const here = page.locator('[data-track="close-link"]').first();
  await here.waitFor({ timeout: 15_000 }).catch(() => {});
  if (await here.count()) await here.click();
  await page.waitForFunction(
    ([id]) => [...document.querySelectorAll(`.link-mark[data-link-id="${id}"]`)].map((el) => el.textContent).join("").includes("paragraph 5"),
    [linkId],
    { timeout: 30_000 },
  ).then(() => check(`${name}: the selected words are the quote`, true), async () => check(`${name}: the selected words are the quote`, false, await markText(linkId)));
  check(`${name}: the reader stays on the document`, page.url().includes(doc) && (await page.locator("[data-link-panel]").count()) === 0);
  await shot(`${name === "reader" ? "6b" : 9}-${name.replace(" ", "-")}-selected`);
}

await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
