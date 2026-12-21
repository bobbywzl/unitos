// Annotations and notes as link ends in the graph (SPEC.md §13, §22), in a
// real browser against the stand-in model: an open link shows each end as a
// card labelled Document, Annotation, or Note; a closed row names its ends
// when one is an annotation or a note; Add link starts from the document or
// one of its annotations and notes and ends on another document or one of
// its annotations and notes; a command that asks for links gets a
// recommended link that ends on an annotation or a note.
//
//   node scripts/qa/ui-graph-note-links.mjs <notebookId> <q116> <q216> <q416> [outDir]
//
// The project is scripts/qa/seed-graph.mjs's with scripts/qa/seed-graph-notes.mjs
// run on it (it prints the four document ids). The app runs on :3311 with
// sign-in off and the stand-in model (scripts/qa/mock-kimi.mjs).
import { chromium } from "playwright-core";

const [NB, Q116, Q216, Q416, OUT = "scripts/qa/out"] = process.argv.slice(2);
if (!NB || !Q116 || !Q216 || !Q416) {
  console.error("usage: node scripts/qa/ui-graph-note-links.mjs <notebookId> <q116> <q216> <q416> [outDir]");
  process.exit(2);
}
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
if (process.env.QA_DARK) await page.addInitScript(() => localStorage.setItem("theme", "dark"));
const shot = (name) => page.screenshot({ path: `${OUT}/${name}${process.env.QA_DARK ? "-dark" : ""}.png` });
await page.goto(`${BASE}/n/${NB}?doc=${Q116}`, { waitUntil: "networkidle", timeout: 120_000 });
await page.locator('[data-track="graph"]').first().click();
const node = (id) => page.locator(`[data-graph-node="${id}"]`).first();
const panel = page.locator("[data-link-panel]");
await node(Q416).waitFor({ timeout: 60_000 });

// ── The look: closed rows name their ends, an open link is two cards ─────
await node(Q416).click();
await panel.waitFor();
const noteRows = panel.locator("[data-link-row]").filter({ has: page.locator("[data-link-row-ends]") });
check("a closed row with an annotation or a note at an end names its two ends", (await noteRows.count()) === 2, `${await noteRows.count()}`);
const plainRows = panel.locator("[data-link-row]").filter({ hasNot: page.locator("[data-link-row-ends]") });
check("a closed row between two passages stays its title alone", (await plainRows.count()) > 0);
const labels = async (row) => row.locator("[data-link-row-ends] [data-link-end-source]").evaluateAll((els) => els.map((e) => e.getAttribute("data-link-end-source")));
const sources = [await labels(noteRows.nth(0)), await labels(noteRows.nth(1))].map((l) => l.join(">")).sort();
check("the rows read Document to Annotation and Document to Note", sources.join(" ") === "document>annotation document>note", sources.join(" "));
await page.waitForTimeout(600);
await shot("1-closed-rows");

// A row by what its closed ends read: an open row carries no end labels,
// so the row is held by its link's id.
const rowWith = async (source) => {
  const id = await panel
    .locator("[data-link-row]")
    .filter({ has: page.locator(`[data-link-row-ends] [data-link-end-source="${source}"]`) })
    .first()
    .getAttribute("data-link-row");
  return panel.locator(`[data-link-row="${id}"]`);
};
const annotationRow = await rowWith("annotation");
await annotationRow.locator("button").first().click();
const cards = annotationRow.locator("[data-link-end]");
check("an open link shows a card per end", (await cards.count()) === 2);
check("the first card is labelled Document", /^Document/.test((await cards.nth(0).innerText()).trim()));
check("the second card is labelled Annotation", /^Annotation/.test((await cards.nth(1).innerText()).trim()));
check("the annotation's card holds its own words", /Is the discipline real\?/.test(await cards.nth(1).innerText()));
check("the annotation's card holds the passage it quotes", /discipline on costs/.test(await cards.nth(1).innerText()));
await page.waitForTimeout(600);
await shot("2-open-annotation-link");
const noteRow = await rowWith("note");
await noteRow.locator("button").first().click();
check("a note's card is labelled Note", /^Note/.test((await noteRow.locator("[data-link-end]").nth(1).innerText()).trim()));
await page.waitForTimeout(600);
await shot("3-open-note-link");

// ── Add link: from an annotation of this document to a note of another ──
await panel.locator('[data-track="graph-panel-close"]').click();
await node(Q116).click();
await panel.waitFor();
await panel.locator('[data-track="graph-link-add"]').click();
const from = panel.locator("[data-link-add-from]");
await from.waitFor();
check("From lists the document, then its annotations and notes", (await from.locator("button").count()) === 3, `${await from.locator("button").count()}`);
check("From starts on the document", (await from.locator("button").first().getAttribute("aria-pressed")) === "true");
await from.locator("[data-link-end-choice]").filter({ hasText: "Is the discipline real?" }).click();
await panel.locator(`[data-link-add-unfold="${Q216}"]`).click();
const choices = panel.locator(`[data-link-add-choices="${Q216}"] [data-link-end-choice]`);
check("a document's row unfolds its annotations and notes", (await choices.count()) === 3, `${await choices.count()}`);
await page.waitForTimeout(500);
await shot("4-add-link");
await choices.filter({ hasText: "Thesis: the ad business" }).click();
await panel.locator('[data-link-row-ends] [data-link-end-source="note"]').first().waitFor({ timeout: 30_000 });
const made = await rowWith("note");
check("the new link reads Annotation to Note", (await labels(made)).join(">") === "annotation>note", (await labels(made)).join(">"));
await made.locator("button").first().click();
check("the new link's cards hold the annotation's and the note's words", /Is the discipline real\?/.test(await made.innerText()) && /Thesis: the ad business/.test(await made.innerText()));
await page.waitForTimeout(600);
await shot("5-new-link");

// ── The assistant: a command that asks for links reads the annotations ──
await panel.locator('[data-track="graph-panel-close"]').click();
const region = page.locator('[role="region"][aria-label="Assistant"]');
const box = region.locator("form[data-assistant-box] textarea");
await box.fill("Link my notes and annotations to the passages that answer them");
await box.press("Enter");
await page.waitForFunction(() => /recommended link/i.test(document.querySelector('[role="region"][aria-label="Assistant"]')?.textContent ?? ""), null, { timeout: 120_000 });
await page.waitForTimeout(1500);
await shot("6-assistant-reply");
// The recommended link that starts on an annotation or a note: in the links
// panel of the document it starts from, under Recommended.
let found = false;
for (const id of [Q416, Q216, Q116]) {
  await node(id).click();
  await panel.waitFor();
  const hit = panel.locator("[data-link-row]").filter({ hasText: "Mock: the passage answers the annotation." }).first();
  if (await hit.count()) {
    const row = panel.locator(`[data-link-row="${await hit.getAttribute("data-link-row")}"]`);
    found = true;
    const ends = (await labels(row)).join(">");
    check("the assistant's link ends on an annotation or a note", /^(annotation|note)>document$/.test(ends), ends);
    await row.locator("button").first().click();
    check("the recommended link carries Accept", (await row.locator('[data-track="link-accept"]').count()) === 1);
    await page.waitForTimeout(600);
    await shot("7-recommended-note-link");
    break;
  }
  await panel.locator('[data-track="graph-panel-close"]').click();
}
check("the assistant proposed a link from an annotation or a note", found);

await browser.close();
console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
