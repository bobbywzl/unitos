// Open on a recommended link's end (SPEC.md §13), in a real browser: the
// document opens at the quote's own words, in view, and they flash.
//
//   node scripts/qa/ui-link-arrival.mjs '<json of seed-link-arrival.mjs>' [outDir]
//
// The app runs on :3111 with sign-in off.
import { chromium } from "playwright-core";

const [SEED, OUT = "scripts/qa/out"] = process.argv.slice(2);
if (!SEED) {
  console.error("usage: node scripts/qa/ui-link-arrival.mjs '<seed json>' [outDir]");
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

/** What flashes now, and whether it is in view. */
const flash = () =>
  page.evaluate(() => {
    const strong = CSS.highlights.get("quote-flash");
    const fade = CSS.highlights.get("quote-flash-fade");
    const range = [...(strong ?? fade ?? [])][0];
    if (!range) return null;
    const rect = range.getBoundingClientRect();
    return { text: range.toString(), strong: Boolean(strong), inView: rect.top >= 0 && rect.bottom <= innerHeight };
  });

for (const [n, end, documentId, quote, other, linkId, button] of [
  [1, "first", seed.fromDocumentId, seed.fromQuote, seed.toDocumentId, seed.linkId, 0],
  [2, "second", seed.toDocumentId, seed.toQuote, seed.fromDocumentId, seed.linkId, 1],
  // The page editor: the quote crosses a bold run.
  [3, "page editor", seed.pageDocumentId, seed.pageQuote, seed.toDocumentId, seed.pageLinkId, 0],
]) {
  // Start in the other document, at its top.
  await page.goto(`${BASE}/n/${seed.notebookId}?doc=${other}`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.locator('[data-track="graph"]').first().click();
  await page.locator('[data-track="graph-recommended-links"]').click();
  const row = page.locator(`[data-link-row="${linkId}"]`);
  await row.locator('[data-track="graph-link-expand"]').click();
  if (n === 1) await page.screenshot({ path: `${OUT}/1-recommended-link-open.png` });
  await row.locator('[data-track="graph-link-open"]').nth(button).click();
  await page.waitForFunction(() => CSS.highlights.has("quote-flash"), null, { timeout: 60_000 });
  check(`${end} end: the address names the document`, page.url().includes(`doc=${documentId}`));
  // The smooth scroll ends inside the strong part of the flash.
  await page.waitForTimeout(700);
  const lit = await flash();
  check(`${end} end: the quote's own words flash`, lit?.text === quote, lit?.text ?? "nothing");
  check(`${end} end: the quote is in view`, lit?.inView === true);
  await page.screenshot({ path: `${OUT}/${n + 1}-${end.replace(" ", "-")}-end-flash.png` });
  await page.waitForTimeout(2000);
  check(`${end} end: the flash ends`, (await flash()) === null);
  check(`${end} end: the page's text is not changed`, (await page.locator("mark, .anchor-flash").count()) === 0);
}

await browser.close();
process.exit(failed ? 1 : 0);
