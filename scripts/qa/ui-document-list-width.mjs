// The document list never scrolls sideways (SPEC.md §6): a title wider than
// its row ends in "…".
// Run: node scripts/qa/ui-document-list-width.mjs <notebookId> <outDir>
// (app on :3111, seeded; the project holds a document with a long title in capitals)
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const [NOTEBOOK, SHOT = "/tmp/document-list-width"] = process.argv.slice(2);
const BASE = process.env.BASE ?? "http://localhost:3111";
mkdirSync(SHOT, { recursive: true });
let failed = 0;
const check = (ok, what) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
const browser = await chromium.launch();
for (const [name, width, height] of [["desktop", 1280, 860], ["narrow", 700, 860], ["phone", 390, 844]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${BASE}/n/${NOTEBOOK}`, { waitUntil: "networkidle" });
  await page.locator('[data-track="document-list"]').click();
  await page.locator('[data-track="documents-sort"]').waitFor();
  for (const sort of ["edited", "added", "title", "kind"]) {
    await page.locator('[data-track="documents-sort"]').click();
    const row = page.locator(`[data-track="documents-sort:${sort}"]`);
    if (await row.count()) await row.click();
    else await page.keyboard.press("Escape");
    await page.waitForTimeout(450);
    const m = await page.evaluate(() => {
      const list = document.querySelector('[data-track="documents-sort"]').closest(".shadow-float");
      const rows = [...list.querySelectorAll("[data-doc-row], [data-folder-row]")];
      return {
        over: list.scrollWidth - list.clientWidth,
        out: rows.filter((r) => r.getBoundingClientRect().right > list.getBoundingClientRect().right + 1).length,
        cut: rows.filter((r) => {
          const title = r.querySelector("[data-row-title]");
          return title && title.scrollWidth > title.clientWidth + 1;
        }).length,
      };
    });
    check(m.over <= 0 && m.out === 0, `${name} ${sort}: no sideways scroll (${m.over}px over, ${m.cut} titles cut)`);
  }
  await page.screenshot({ path: `${SHOT}/${name}.png` });
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
