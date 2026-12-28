// The assistant in the graph (SPEC.md §22), in a real browser against the
// stand-in model: the box floats at the foot of the canvas; words typed are
// matched against the titles, the links, and the documents' text before
// anything is sent; a row opens what it names; Enter asks the assistant; a
// command to remove links proposes them and removes one only on Remove.
//
//   node scripts/qa/ui-graph-assistant.mjs <notebookId> <documentId> [outDir]
//
// The project is scripts/qa/seed-graph.mjs's. The app runs on :3311 with
// sign-in off and the stand-in model (scripts/qa/mock-kimi.mjs).
import { chromium } from "playwright-core";

const [NB, DOC, OUT = "scripts/qa/out"] = process.argv.slice(2);
if (!NB || !DOC) {
  console.error("usage: node scripts/qa/ui-graph-assistant.mjs <notebookId> <documentId> [outDir]");
  process.exit(2);
}
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: process.env.QA_DARK ? "dark" : "light" });
const page = await context.newPage();
const shot = (name) => page.screenshot({ path: `${OUT}/${name}${process.env.QA_DARK ? "-dark" : ""}.png` });
await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120_000 });
await page.locator('[data-track="graph"]').first().click();
const region = page.locator('[role="region"][aria-label="Assistant"]');
const box = region.locator("form[data-assistant-box] textarea");
await box.waitFor({ timeout: 60_000 });
const panel = region.locator("[data-assistant-search]");
const rows = (kind) => panel.locator(`[data-search-kind="${kind}"]`);
const pill = async (track) => Number(await page.locator(`[data-track="${track}"] span`).last().innerText());

check("the box is there when the graph opens, with no button to press first", await box.isVisible());
check("the box reads Search or ask", (await box.getAttribute("placeholder")) === "Search or ask");
check("the word Stitch is nowhere in the graph", !/stitch/i.test(await page.locator("body").innerText()));
await page.waitForTimeout(800);
await shot("1-box");

// A conversation an earlier run kept is cleared first.
if (await region.locator('[data-track="stitch-expand"] span').count()) {
  await region.locator('[data-track="stitch-expand"]').click();
  await region.locator('button[data-track="stitch-clear"]').click();
  await page.waitForTimeout(6500);
}

// The box with the keys and nothing typed: the commands to start from.
await box.click();
const chips = await region.locator('[data-track^="stitch-suggest"]').allInnerTexts();
check("an empty box with the keys shows the commands", chips.length === 7 && /Remove the weak links/.test(chips[4]) && /Group by topic/.test(chips[6]), chips.join(" | "));
await page.waitForTimeout(500);
await shot("2-commands");

// Words typed are matched before anything is sent.
let asked = 0;
page.on("request", (r) => {
  if (r.method() === "POST" && r.url().endsWith(`/api/notebooks/${NB}/stitch`)) asked++;
});
await box.fill("Q1 2016");
await panel.waitFor({ timeout: 10_000 });
await rows("text").first().waitFor({ timeout: 10_000 });
check("a title's words find the document", (await rows("document").count()) >= 1 && /Q1 2016/.test(await rows("document").first().innerText()));
check("the first row asks the assistant", /^Ask\s+Q1 2016/.test(await panel.locator('[data-search-row="0"]').innerText()));
check("the matched words are bold", (await rows("document").first().locator("b").allInnerTexts()).join(" ") === "Q1 2016");
await shot("3-search-title");

await box.fill("mobile search");
await rows("text").first().waitFor({ timeout: 10_000 });
await page.waitForTimeout(400);
const linkRows = await rows("link").count();
const textRows = await rows("text").count();
check("a passage's words find links and text", linkRows >= 1 && textRows >= 2, `${linkRows} links, ${textRows} passages`);
check("a text row names its document", /Q\d 201\d/.test(await rows("text").first().innerText()));
check("a link row names its two documents", /⇄/.test(await rows("link").first().innerText()));
await shot("4-search-links-text");

await box.fill("MOBILE   data centers");
await page.waitForTimeout(700);
check("every word must be in the text: no passage holds both", (await rows("text").count()) === 0);
await box.fill("zzqx");
await page.waitForTimeout(700);
check("no match leaves the Ask row alone", (await panel.locator("[data-search-row]").count()) === 1);
check("no model ran while typing", asked === 0);

// A link row opens the link in its pair's links panel.
await box.fill("mobile search");
await rows("link").first().waitFor({ timeout: 10_000 });
const linkText = (await rows("link").first().locator("span span").first().innerText()).replace(/…/g, "").slice(0, 30);
await rows("link").first().click();
const side = page.locator("aside").last();
await side.waitFor({ timeout: 10_000 });
await page.waitForTimeout(600);
check("a link row opens the links panel with the link open", (await side.locator('[aria-expanded="true"]').count()) >= 1, linkText);
check("the search panel closed and the words stay in the box", (await panel.count()) === 0 && (await box.inputValue()) === "mobile search");
await shot("5-link-opened");

// A document row opens the document's links panel; the arrow keys choose it.
await box.fill("Q3 2017");
await rows("document").first().waitFor({ timeout: 10_000 });
await box.press("ArrowDown");
check("the arrow key moves to the first match", (await panel.locator('[data-search-row="1"]').getAttribute("aria-selected")) === "true");
await box.press("Enter");
await page.waitForTimeout(600);
check("Enter on a document row opens its links panel", /Q3 2017/.test(await page.locator("aside").last().innerText()) && asked === 0);

// Enter with no row chosen asks the assistant.
await box.fill("Extract the points where the documents talk about capital spending");
await page.waitForTimeout(400);
check("a long message is not a search", (await panel.count()) === 0);
await box.fill("capital spending");
await rows("text").first().waitFor({ timeout: 10_000 });
await box.press("Enter");
await page.waitForFunction(() => /Mock point one/.test(document.querySelector('[role="region"][aria-label="Assistant"]')?.textContent ?? ""), null, { timeout: 120_000 });
await page.waitForTimeout(800);
check("Enter asks the assistant and the answer stands over the box", asked === 1 && /Mock point two/.test(await region.innerText()));
check("the answer says how many documents were read, in one line", /Read \d+ of \d+ documents/.test(await region.innerText()) && !/blocks read/.test(await region.innerText()));
await shot("6-answer");

// A command to remove links: proposed, and removed only on Remove.
const linksBefore = (await pill("graph-recommended-links"));
const countsBefore = await page.locator("h1 + span").innerText();
await box.fill("Remove the weak links");
await box.press("Enter");
const removals = region.locator("[data-assistant-removals] li");
await removals.first().waitFor({ timeout: 120_000 });
await page.waitForTimeout(800);
check("two links are proposed, the alias that names no link dropped", (await removals.count()) === 2);
check("nothing is removed before Remove", (await pill("graph-recommended-links")) === linksBefore && (await page.locator("h1 + span").innerText()) === countsBefore);
await shot("7-removal-proposed");
await removals.nth(0).locator('[data-track="assistant-removal-remove"]').click();
await page.waitForFunction(() => /Removed/.test(document.querySelector("[data-assistant-removals] li")?.textContent ?? ""), null, { timeout: 30_000 });
await removals.nth(1).locator('[data-track="assistant-removal-keep"]').click();
await page.waitForTimeout(1500);
const countsAfter = await page.locator("h1 + span").innerText();
const linksAfter = await pill("graph-recommended-links");
check("Remove removes that one link", countsAfter !== countsBefore || linksAfter === linksBefore - 1, `${countsBefore} / ${linksBefore} -> ${countsAfter} / ${linksAfter}`);
check("Keep keeps the other", /Kept/.test(await removals.nth(1).innerText()));
await shot("8-removal-answered");

// A reload keeps the conversation and the answers.
await page.reload({ waitUntil: "networkidle" });
if (!(await box.count())) await page.locator('[data-track="graph"]').first().click();
await box.waitFor({ timeout: 30_000 });
await page.waitForTimeout(1500);
if (!(await removals.count())) await region.locator('[data-track="stitch-expand"]').click();
await removals.first().waitFor({ timeout: 10_000 });
check("a reload keeps Removed and Kept", /Removed/.test(await removals.nth(0).innerText()) && /Kept/.test(await removals.nth(1).innerText()));

// ✕ closes the conversation; the box stays; the button opens it again.
await region.locator('[data-track="stitch-collapse"]').click();
check("✕ closes the conversation and the box stays", (await removals.count()) === 0 && (await box.isVisible()));
await page.waitForTimeout(400);
await shot("9-conversation-closed");

// A text row opens its document at the passage.
await box.fill("Other Bets milestones");
await rows("text").first().waitFor({ timeout: 10_000 });
await rows("text").first().click();
await page.waitForURL(/[?&]block=/, { timeout: 30_000 });
const url = new URL(page.url());
await page.waitForTimeout(1500);
check("a text row opens its document at the passage", (await page.locator(`[data-block-id="${url.searchParams.get("block")}"]`).count()) >= 1, url.search);
check("the graph closed on the way", (await region.count()) === 0);
await shot("10-passage-opened");

await browser.close();
console.log(failed === 0 ? "\nAll checks pass." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
