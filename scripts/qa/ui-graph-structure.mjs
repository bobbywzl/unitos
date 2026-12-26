// Commands that change the graph's structure, and Undo (SPEC.md §13, §22),
// in a real browser against the stand-in model: a tree, groups by the links,
// groups by the model, the grid; the Undo pill after each, after a moved
// node, Arrange, recommended links a command made, and links accepted,
// dismissed, and removed.
//
//   node scripts/qa/ui-graph-structure.mjs <notebookId> <documentId> [outDir]
//
// The project is a fresh scripts/qa/seed-graph.mjs's. The app runs on :3311
// with sign-in off and the stand-in model (scripts/qa/mock-kimi.mjs).
// QA_DARK=1: dark mode.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const [NB, DOC, OUT = "scripts/qa/out"] = process.argv.slice(2);
if (!NB || !DOC) {
  console.error("usage: node scripts/qa/ui-graph-structure.mjs <notebookId> <documentId> [outDir]");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
const DARK = Boolean(process.env.QA_DARK);
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
if (DARK) await context.addInitScript(() => localStorage.setItem("theme", "dark"));
const page = await context.newPage();
const shot = (name) => page.screenshot({ path: `${OUT}/${name}${DARK ? "-dark" : ""}.png` });
const region = page.locator('[role="region"][aria-label="Assistant"]');
const box = region.locator("form[data-assistant-box] textarea");
const pill = page.locator("[data-graph-undo]");
const mark = region.locator('[data-track="stitch-expand"]');
const pillText = async () => ((await pill.count()) ? ((await pill.locator("span").first().textContent()) ?? "") : "");
const settle = () => page.waitForTimeout(900);
/** Where each node stands in the graph's own coordinates. */
const places = () =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll(".react-flow__node")].map((el) => {
        const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(el.style.transform);
        return [el.getAttribute("data-id"), m ? [Math.round(Number(m[1])), Math.round(Number(m[2]))] : null];
      }),
    ),
  );
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const groupNames = () => page.locator("[data-graph-group]").evaluateAll((els) => els.map((e) => e.getAttribute("data-graph-group")));
const recommended = async () =>
  Number(((await page.locator('[data-track="graph-recommended-links"]').textContent()) ?? "").match(/\d+/)?.[0] ?? NaN);
const titles = () =>
  page.evaluate(() =>
    Object.fromEntries([...document.querySelectorAll(".react-flow__node")].map((el) => [el.querySelector(".line-clamp-3")?.textContent.trim(), el.getAttribute("data-id")])),
  );
async function say(text) {
  await box.fill(text);
  await box.press("Enter");
}
async function openGraph() {
  await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120_000 });
  if (!(await box.count())) await page.locator('[data-track="graph"]').first().click();
  await box.waitFor({ timeout: 60_000 });
  await page.locator(".react-flow__node").first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
}

await openGraph();
await page.evaluate((nb) => {
  localStorage.removeItem(`unitos-graph-places:${nb}`);
  localStorage.removeItem(`unitos-graph-structure:${nb}`);
}, NB);
await openGraph();
const grid = await places();
check("the graph opens with no Undo pill", (await pill.count()) === 0);

// ── A tree, at once ─────────────────────────────────────────────────────
await box.fill("show this as a tree");
check("a structure command reads Task while typed", (await region.locator('[data-track="stitch-send"]').getAttribute("data-intent")) === "task");
const sentAt = Date.now();
await box.press("Enter");
await pill.waitFor({ timeout: 5_000 });
check("a plain command runs with no wait", Date.now() - sentAt < 1500, `${Date.now() - sentAt} ms`);
await settle();
const tree = await places();
check("the nodes moved to a tree", !same(tree, grid));
const ys = [...new Set(Object.values(tree).map((p) => p[1]))].sort((a, b) => a - b);
check("the tree has a root row and rows under it", ys.length >= 3 && Object.values(tree).filter((p) => p[1] === ys[0]).length <= 3, `rows at ${ys.join(", ")}`);
check("the pill says Tree and offers Undo", (await pillText()) === "Tree" && (await pill.locator('[data-track="graph-undo"]').count()) === 1);
check("the conversation is folded, so the graph shows", (await region.locator('[data-track="stitch-collapse"]').count()) === 0);
await shot("1-tree");
await mark.click();
check("the reply says what the graph is", (await region.getByText("The graph is a tree.").count()) >= 1);
check("the turn offers its own Undo", (await region.locator("[data-turn-undo]").count()) >= 1);
await shot("1b-tree-turn");
await region.locator('[data-track="stitch-collapse"]').click();

await pill.locator('[data-track="graph-undo"]').click();
await settle();
check("Undo slides the nodes back to the grid", same(await places(), grid));
check("the pill goes with its last step", (await pill.count()) === 0);

// ── Groups by the links, at once ────────────────────────────────────────
await say("cloud map");
await pill.waitFor({ timeout: 5_000 });
await settle();
const byLinks = await groupNames();
check("cloud map draws groups made by the links", byLinks.length >= 1 && !same(await places(), grid), byLinks.join(" | "));
check("the pill says Groups", (await pillText()) === "Groups");
await shot("2-groups-by-links");

// ── Groups by the model ─────────────────────────────────────────────────
await say("group by year");
await page.waitForFunction(() => [...document.querySelectorAll("[data-graph-group]")].some((e) => e.getAttribute("data-graph-group") === "2016"), null, { timeout: 30_000 });
await settle();
const byYear = await groupNames();
check("group by year draws the model's groups, named", same([...byYear].sort(), ["2016", "2017", "Other"]), byYear.join(" | "));
const grouped = await places();
const ids = await titles();
const xs = (year) => Object.entries(ids).filter(([title]) => title.includes(year)).map(([, id]) => grouped[id]);
const boxOf = (ps) => ({ x0: Math.min(...ps.map((p) => p[0])), x1: Math.max(...ps.map((p) => p[0])) + 220, y0: Math.min(...ps.map((p) => p[1])), y1: Math.max(...ps.map((p) => p[1])) + 104 });
const b16 = boxOf(xs("2016"));
check("a group's documents stand together", xs("2016").length >= 4 && b16.x1 - b16.x0 < 1100 && b16.y1 - b16.y0 < 700, JSON.stringify(b16));
await shot("3-groups-by-year");
await mark.click();
check("the reply counts the groups", (await region.getByText("The graph is in 3 groups.").count()) >= 1);
await region.locator('[data-track="stitch-collapse"]').click();

// A moved node.
const first = page.locator(".react-flow__node").first();
const at = await first.boundingBox();
await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
await page.mouse.down();
await page.mouse.move(at.x + at.width / 2 + 90, at.y + at.height / 2 + 60, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(400);
check("a moved node leaves a step", (await pillText()) === "Moved" && !same(await places(), grouped));
await page.keyboard.press("Control+z");
await settle();
check("Ctrl+Z takes the move back", same(await places(), grouped));
check("the pill shows the step before", (await pillText()) === "Groups");

// Arrange, and its Undo.
await page.locator('[data-track="graph-arrange"]').click();
await settle();
check("Arrange puts the grid back and drops the groups", same(await places(), grid) && (await groupNames()).length === 0);
check("the pill says Arranged", (await pillText()) === "Arranged");
await pill.locator('[data-track="graph-undo"]').click();
await settle();
check("Undo of Arrange brings the groups back", same(await places(), grouped) && (await groupNames()).length === 3);

// The structure is kept across a reload.
await openGraph();
check("a reload keeps the structure", same(await places(), grouped) && (await groupNames()).length === 3);

// A named root, by the model.
await say("a tree from DD Notes");
await page.waitForFunction(() => document.querySelectorAll("[data-graph-group]").length === 0, null, { timeout: 30_000 });
await settle();
const rooted = await places();
const top = Math.min(...Object.values(rooted).map((p) => p[1]));
check("the document the command names is the root", rooted[ids["DD Notes"]][1] === top, JSON.stringify(rooted[ids["DD Notes"]]));
await shot("4-tree-from-a-document");

await say("back to the grid");
await settle();
check("back to the grid is the grid", same(await places(), grid) && (await pillText()) === "Grid");

// ── Links a command made ────────────────────────────────────────────────
const before = await recommended();
await say("Link these documents MOCK-MANY");
await region.locator("[data-links-made]").last().waitFor({ timeout: 120_000 });
await page.waitForTimeout(1500);
const after = await recommended();
check("a command to link makes recommended links", after > before, `${before} -> ${after}`);
check("the pill counts them", /^\d+ links? recommended$/.test(await pillText()), await pillText());
await shot("5-links-made");
await region.locator("[data-links-made] [data-turn-undo]").last().click();
await page.waitForFunction((n) => Number((document.querySelector('[data-track="graph-recommended-links"]')?.textContent ?? "").match(/\d+/)?.[0]) === n, before, { timeout: 30_000 });
check("the turn's Undo removes the links the command made", (await recommended()) === before);
check("the turn reads Undone", (await region.locator("[data-links-made='undone'] [data-turn-undone]").count()) >= 1);
check("the step left the pill", !/recommended/.test(await pillText()));
await shot("6-links-undone");

// ── A page a command wrote ──────────────────────────────────────────────
const generatedCount = async () =>
  Number(((await page.locator('[data-track="graph-generated"]').textContent()) ?? "").match(/\d+/)?.[0] ?? NaN);
const pages = await generatedCount();
await say("Write one page that combines what they say about costs");
await page.waitForFunction((n) => Number((document.querySelector('[data-track="graph-generated"]')?.textContent ?? "").match(/\d+/)?.[0]) === n, pages + 1, { timeout: 120_000 });
await page.waitForTimeout(800);
check("a page written leaves a step", (await pillText()) === "Page written");
page.once("dialog", (dialog) => void dialog.dismiss());
await pill.locator('[data-track="graph-undo"]').click();
await page.waitForTimeout(800);
check("Undo of a page asks first, and No keeps the page and the step", (await generatedCount()) === pages + 1 && (await pillText()) === "Page written");
page.once("dialog", (dialog) => void dialog.accept());
await pill.locator('[data-track="graph-undo"]').click();
await page.waitForFunction((n) => Number((document.querySelector('[data-track="graph-generated"]')?.textContent ?? "").match(/\d+/)?.[0]) === n, pages, { timeout: 30_000 });
check("Undo removes the page the command wrote", (await generatedCount()) === pages);
await region.locator('[data-track="stitch-collapse"]').click();

// ── Recommended links: dismiss, accept, all ─────────────────────────────
await page.locator('[data-track="graph-recommended-links"]').click();
await page.locator('[data-track="link-dismiss"]').first().waitFor({ timeout: 10_000 });
const waitCount = (n) =>
  page.waitForFunction((want) => Number((document.querySelector('[data-track="graph-recommended-links"]')?.textContent ?? "").match(/\d+/)?.[0]) === want, n, { timeout: 30_000 });
const firstRow = () => page.locator("aside [data-link-row]").first().getAttribute("data-link-row");
const gone = await firstRow();
await page.locator('[data-track="link-dismiss"]').first().click();
await waitCount(before - 1);
check("Dismiss leaves a step", (await pillText()) === "Link dismissed");
await shot("7-link-dismissed");
await pill.locator('[data-track="graph-undo"]').click();
await waitCount(before);
check("Undo brings the dismissed link back, the same link", (await page.locator(`aside [data-link-row="${gone}"]`).count()) === 1);

await page.locator('[data-track="link-accept"]').first().click();
await waitCount(before - 1);
check("Accept leaves a step", (await pillText()) === "Link accepted");
await pill.locator('[data-track="graph-undo"]').click();
await waitCount(before);
check("Undo makes the accepted link a recommended link again", (await page.locator(`aside [data-link-row="${gone}"]`).count()) === 1);

await page.locator('[data-track="links-dismiss-all"]').click();
await page.locator('[data-track="links-dismiss-all-confirm"]').click();
await waitCount(0);
await page.waitForFunction(() => !document.querySelector("[data-all-links-progress]"), null, { timeout: 30_000 });
check("Dismiss all leaves one step for all", (await pillText()) === `${before} links dismissed`, await pillText());
await shot("8-all-dismissed");
await pill.locator('[data-track="graph-undo"]').click();
await waitCount(before);
check("Undo brings every dismissed link back", (await recommended()) === before);
await page.waitForTimeout(600);
await shot("9-all-back");

// ── A link removed in the links panel ───────────────────────────────────
await page.locator('[data-track="graph-recommended-links"]').click();
const panel = page.locator("[data-link-panel]");
const linkRows = panel.locator('section:has([data-link-list="links"]) [data-link-row]');
await page.locator(`.react-flow__node[data-id="${ids["Q2 2016"]}"]`).click();
await linkRows.first().waitFor({ timeout: 10_000 });
const had = await linkRows.count();
await linkRows.first().locator("button").first().click();
await panel.locator('[data-track="graph-link-remove"]').click();
await panel.locator('[data-track="graph-link-remove-confirm"]').click();
await page.waitForFunction((n) => document.querySelectorAll('[data-link-panel] section:has([data-link-list="links"]) [data-link-row]').length === n, had - 1, { timeout: 30_000 });
check("Remove leaves a step", (await pillText()) === "Link removed");
await pill.locator('[data-track="graph-undo"]').click();
await page.waitForFunction((n) => document.querySelectorAll('[data-link-panel] section:has([data-link-list="links"]) [data-link-row]').length === n, had, { timeout: 30_000 });
check("Undo brings the removed link back", (await linkRows.count()) === had);

await browser.close();
console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
