// Accept all and Dismiss all on recommended links (SPEC.md §13), in a real
// browser: the links panel's Dismiss all removes that document's recommended
// links alone, Cancel changes nothing, and the Recommended links list's
// Accept all makes every recommended link left a link.
//   node scripts/qa/ui-links-all.mjs <notebookId> <outDir>
// The project is a fresh scripts/qa/seed-graph.mjs's. The app runs on :3311.
import { chromium } from "playwright-core";
import { PrismaClient } from "@prisma/client";
const [NB, OUT] = process.argv.slice(2);
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
let failed = 0;
const check = (n, ok, d = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`); if (!ok) failed++; };
const db = new PrismaClient();
const inProject = { fromDocument: { notebooks: { some: { notebookId: NB } } } };
const total = () => db.docLink.count({ where: inProject });
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto(`${BASE}/n/${NB}`, { waitUntil: "networkidle", timeout: 180000 });
await page.locator('[data-track="graph"]').first().click();
await page.locator(".react-flow__node").first().waitFor({ timeout: 60000 });
await page.waitForTimeout(1500);
const pillCount = async () => Number(((await page.locator('[data-track="graph-recommended-links"]').textContent()) ?? "").match(/\d+/)?.[0] ?? NaN);
const start = await total();
const pill0 = await pillCount();

// The links panel: the node with the most recommended links.
const panel = page.locator("[data-link-panel]");
const recRows = panel.locator('section:has([data-link-list="recommended"]) [data-link-row]');
const linkRows = panel.locator('section:has([data-link-list="links"]) [data-link-row]');
let best = null;
for (const id of await page.locator(".react-flow__node").evaluateAll((els) => els.map((e) => e.getAttribute("data-id")))) {
  await page.locator(`.react-flow__node[data-id="${id}"]`).click();
  await page.waitForTimeout(350);
  const n = await recRows.count();
  if (!best || n > best.n) best = { id, n, made: await linkRows.count() };
}
check("a document has two recommended links at the least", best.n >= 2, `${best.n}`);
await page.locator(`.react-flow__node[data-id="${best.id}"]`).click();
await page.waitForTimeout(400);
await page.screenshot({ path: `${OUT}/1-links-panel-buttons.png` });
await panel.locator('[data-track="links-dismiss-all"]').click();
check("Dismiss all asks with the count", ((await panel.locator("[data-all-links-ask]").textContent()) ?? "").includes(`Dismiss ${best.n}`));
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/2-links-panel-ask.png` });
await panel.locator('[data-track="links-all-cancel"]').click();
await page.waitForTimeout(300);
check("Cancel removes nothing", (await total()) === start && (await recRows.count()) === best.n);
await panel.locator('[data-track="links-dismiss-all"]').click();
await panel.locator('[data-track="links-dismiss-all-confirm"]').click();
await page.waitForFunction(() => !document.querySelector('[data-link-list="recommended"]'), null, { timeout: 60000 });
await page.waitForTimeout(800);
check("Dismiss all removed that document's recommended links", (await total()) === start - best.n, `${start} to ${await total()}`);
check("the document's links stay", (await linkRows.count()) === best.made, `${best.made} links`);
check("the pill counts the rest", (await pillCount()) === pill0 - best.n, `${pill0} to ${await pillCount()}`);
await page.screenshot({ path: `${OUT}/3-links-panel-dismissed.png` });

// The Recommended links list: Accept all.
await page.locator('[data-track="graph-recommended-links"]').click();
await page.waitForTimeout(1500);
const left = pill0 - best.n;
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/4-list-buttons.png` });
await page.locator('[data-track="links-accept-all"]').click();
check("Accept all asks with the count", ((await page.locator("[data-all-links-ask]").textContent()) ?? "").includes(`Accept ${left}`));
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/5-list-ask.png` });
const before = new Date();
await page.locator('[data-track="links-accept-all-confirm"]').click();
await page.waitForFunction(() => !document.querySelector("[data-all-links-progress]") && !document.querySelector("[data-all-links-ask]"), null, { timeout: 60000 });
await page.waitForTimeout(1000);
check("Accept all removes no link", (await total()) === start - best.n);
check("no recommended link is left", (await db.docLink.count({ where: { ...inProject, recommended: true } })) === 0);
check("each one is accepted", (await db.docLink.count({ where: { ...inProject, acceptedAt: { gte: before } } })) === left, `${left}`);
check("the pill is gone or reads 0", !(await page.locator('[data-track="graph-recommended-links"]').count()) || (await pillCount()) === 0);
await page.screenshot({ path: `${OUT}/6-list-accepted.png` });
await db.$disconnect();
await browser.close();
console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
