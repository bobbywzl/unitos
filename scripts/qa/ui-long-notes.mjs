// A long note or annotation opens on a preview with More (SPEC.md §6).
// Seed first: node scripts/qa/seed-long-notes.mjs <notebookId> <documentId>
// Usage: node scripts/qa/ui-long-notes.mjs <notebookId> <documentId> <outDir>
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const [NB, DOC, OUT] = process.argv.slice(2);
const BASE = process.env.QA_BASE ?? "http://localhost:3111";

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
let failed = false;
const check = (name, ok, got) => {
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (got ${JSON.stringify(got)})`}`);
};

for (const dark of [false, true]) {
  const sfx = dark ? "-dark" : "";
  const context = await browser.newContext({ viewport: { width: 1430, height: 900 }, deviceScaleFactor: 2 });
  await context.addInitScript((d) => {
    if (d) localStorage.setItem("theme", "dark");
    const nb = location.pathname.split("/")[2];
    for (const store of ["unitos-annotations-view", "unitos-notes-view"]) {
      localStorage.setItem(`${store}:${nb}`, JSON.stringify({ view: "expanded", exceptions: [] }));
    }
  }, dark);
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${BASE}/n/${NB}?doc=${DOC}`);
  await page.waitForSelector('button[data-track="notes"]');
  await page.click('button[data-track="notes"]');
  await page.waitForSelector("[data-note-id] .long-body");
  await page.waitForTimeout(800);

  // Notes tray: the long note is cut, the short notes are not.
  const tray = page.locator("aside, body").last();
  const long = page.locator("[data-note-id]:has(.long-body[data-long])").first();
  check(`tray: one long note${sfx}`, (await page.locator("[data-note-id] .long-body[data-long]:visible").count()) === 1);
  check(`tray: the long note is cut${sfx}`, (await long.locator(".long-body[data-cut]").count()) === 1);
  const cutHeight = await long.locator(".long-body-text").evaluate((el) => el.clientHeight);
  check(`tray: the preview is 184px${sfx}`, cutHeight === 184, cutHeight);
  check(`tray: a short note has no More${sfx}`, (await page.locator("[data-note-id]:not(:has([data-long])) .long-body-more").count()) === 0);
  await page.screenshot({ path: `${OUT}/1-note-preview${sfx}.png` });

  await long.locator('[data-track="long-more"]').click();
  await page.waitForTimeout(300);
  const whole = await long.locator(".long-body-text").evaluate((el) => [el.clientHeight, el.scrollHeight]);
  check(`tray: More shows the note whole${sfx}`, whole[0] === whole[1] && whole[0] > 320, whole);
  check(`tray: More did not open the editor${sfx}`, (await long.locator("[contenteditable=true], textarea").count()) === 0);
  await long.locator('[data-track="long-less"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/2-note-whole${sfx}.png` });
  await long.locator('[data-track="long-less"]').click();
  await page.waitForTimeout(300);
  check(`tray: Less puts the preview back${sfx}`, (await long.locator(".long-body[data-cut]").count()) === 1);

  // A search shows the body whole: the match is never under the cut.
  await page.fill('input[placeholder="Search notes"]', "Apple's incentive");
  await page.waitForTimeout(600);
  const found = page.locator("[data-note-id]:visible").first();
  check(`tray: a search shows no More${sfx}`, (await page.locator("[data-note-id] .long-body-more:visible").count()) === 0);
  check(`tray: the match shows${sfx}`, (await found.locator(".search-hit").count()) > 0);
  await page.fill('input[placeholder="Search notes"]', "");

  // Annotations tab.
  await page.click('button[data-track="annotations"]');
  await page.waitForSelector("[data-annotation-id] .long-body");
  await page.waitForTimeout(800);
  check(`annotations: two long cards${sfx}`, (await page.locator("[data-annotation-id] .long-body[data-cut]:visible").count()) === 2);
  check(`annotations: each long card has its gist${sfx}`, (await page.locator("[data-annotation-id] .long-body-lead:visible").count()) === 2);
  check(`annotations: a short card has no More${sfx}`, (await page.locator("[data-annotation-id]:not(:has([data-long])) .long-body-more").count()) === 0);
  await page.screenshot({ path: `${OUT}/3-annotation-preview${sfx}.png` });
  await page.locator('[data-annotation-id] [data-track="long-more"]:visible').first().click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/4-annotation-whole${sfx}.png` });

  // The full pages draw the same cards.
  await page.goto(`${BASE}/n/${NB}/notes`);
  await page.waitForSelector("[data-note-id] .long-body");
  await page.waitForTimeout(800);
  check(`notes full page: the long note is cut${sfx}`, (await page.locator("[data-note-id] .long-body[data-cut]").count()) === 1);
  await page.screenshot({ path: `${OUT}/5-notes-full-page${sfx}.png` });
  check(`no console error${sfx}`, errors.length === 0, errors.slice(0, 2));
  await context.close();
  void tray;
}
await browser.close();
process.exit(failed ? 1 : 0);
