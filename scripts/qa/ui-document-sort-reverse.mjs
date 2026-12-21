// Every sort of the document list but Custom order reverses (SPEC.md §6).
// Run: node scripts/qa/ui-document-sort-reverse.mjs <notebookId> <outDir>
// (app on :3111, seeded; the project holds documents with different titles)
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const [NOTEBOOK, SHOT = "/tmp/document-sort-reverse"] = process.argv.slice(2);
const BASE = process.env.BASE ?? "http://localhost:3111";
mkdirSync(SHOT, { recursive: true });
let failed = 0;
const check = (ok, what) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
const browser = await chromium.launch();
for (const scheme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await page.addInitScript((s) => {
    if (s === "dark") localStorage.setItem("theme", "dark");
  }, scheme);
  await page.goto(`${BASE}/n/${NOTEBOOK}`, { waitUntil: "networkidle" });
  const sortPill = page.locator('[data-track="documents-sort"]');
  const openList = async () => {
    if (!(await sortPill.isVisible().catch(() => false))) await page.locator('[data-track="document-list"]').click();
    await sortPill.waitFor();
  };
  await openList();
  const rows = () => page.locator("[data-doc-row]").evaluateAll((els) => els.map((e) => e.textContent.trim()));
  const pick = async (sort) => {
    await openList();
    if (!(await page.locator("[data-sort-menu]").count())) await sortPill.click();
    const row = page.locator(`[data-track="documents-sort:${sort}"]`);
    if (await row.count()) await row.click();
    else await page.keyboard.press("Escape");
    await page.waitForTimeout(350);
  };
  const reverse = async () => {
    await openList();
    if (!(await page.locator("[data-sort-menu]").count())) await sortPill.click();
    await page.locator('[data-track="documents-sort-reverse"]').click();
    await page.waitForTimeout(350);
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const sort of ["edited", "added", "title", "kind"]) {
    await pick(sort);
    const before = await rows();
    await reverse();
    const after = await rows();
    check(
      await page.locator('[data-track="documents-sort-reverse"]').getAttribute("data-reversed") === "true",
      `${scheme} ${sort}: the arrow turns`,
    );
    if (sort === "kind") check(!same(before, after) || before.length < 2, `${scheme} kind: the kinds turn round`);
    else check(same([...before].reverse(), after), `${scheme} ${sort}: the rows turn round (${before[0]} → ${after[0]})`);
    await page.screenshot({ path: `${SHOT}/${sort}-reversed${scheme === "dark" ? "-dark" : ""}.png` });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    await page.reload({ waitUntil: "networkidle" });
    await openList();
    check(same(await rows(), after), `${scheme} ${sort}: kept after a reload`);
    await reverse();
    check(same(await rows(), before), `${scheme} ${sort}: a second press puts it back`);
    await page.screenshot({ path: `${SHOT}/${sort}${scheme === "dark" ? "-dark" : ""}.png` });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
  }
  await pick("custom");
  await openList();
  await sortPill.click();
  check((await page.locator('[data-sort-menu] [aria-selected="true"]').getAttribute("data-reversed")) === null, `${scheme} custom: no arrow`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await pick("edited");
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
