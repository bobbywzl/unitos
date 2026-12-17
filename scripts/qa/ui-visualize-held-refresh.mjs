// Visualize in a tab an older build drew (SPEC.md §6, lib/held-router.ts), in
// a real browser against the mock model: a highlight the reader makes while
// Visualize runs refreshes the page, and that refresh must not load the page
// until the run ends. Then the page loads once, the visualization is in its
// card, and the pane stands where it stood. The script answers the sync poll
// with another build and every RSC fetch as a new build answers an old tab.
//
//   NB=<project> DOC=<long document> [PARA=40] [TAG=reader] \
//     node scripts/qa/ui-visualize-held-refresh.mjs [outDir]
//
// The app runs on :3111 with NEXT_PUBLIC_BUILD=build-a and sign-in off; the
// mock with MOCK_KIMI_DELAY_MS=8000. DOC holds paragraphs that start
// "Paragraph <n> says", 60 or more; PARA and PARA-1 carry no mark yet. Run it
// on an article and on a blank document.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const { NB, DOC } = process.env;
const TAG = process.env.TAG ?? "reader";
const BASE = process.env.QA_BASE ?? "http://localhost:3111";
const OUT = process.argv[2] ?? "scripts/qa/out";
mkdirSync(OUT, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); if (!ok) failed++; };
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const t0 = Date.now();
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1), ...a);
let loads = 0, pressed = false, pressedAt = 0, loadAt = null;
page.on("load", () => { loads++; if (pressed && loadAt === null) { loadAt = Date.now() - pressedAt; log("PAGE LOAD after the press"); } });
// A newer build is live from the press on: the sync poll names it, and an
// RSC fetch answers as a new build's does to an old tab (a full page load).
await page.route(/\/sync/, async (route) => {
  const res = await route.fetch();
  const json = await res.json();
  if (pressed) json.build = "build-b";
  await route.fulfill({ response: res, json });
});
await page.route(/_rsc=/, async (route) => {
  if (pressed) { log("refresh fetch -> a newer build answers"); await route.fulfill({ status: 200, contentType: "text/html", body: "<html></html>" }); }
  else await route.continue();
});
await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "load", timeout: 180000 });
await page.waitForSelector("[data-reader-root]", { timeout: 60000 });
await page.waitForTimeout(4000);
const st = () => page.evaluate(() => ({
  top: document.querySelector("[data-reader-root]")?.scrollTop,
  cards: [...document.querySelectorAll("[data-side-card]")].map((c) => c.innerText.slice(0, 30).replace(/\n/g, " ")),
  picture: !!document.querySelector("[data-side-card] img"),
}));
const para = (n) => page.locator("[data-reader-root] p, [data-reader-root] [data-block-id]").filter({ hasText: `Paragraph ${n} says` }).first();
const select = async (n, from = 10, to = 300) => {
  const box = await para(n).boundingBox();
  await page.mouse.move(box.x + from, box.y + 12); await page.mouse.down(); await page.mouse.move(box.x + to, box.y + 12, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(1000);
};
const N = Number(process.env.PARA ?? 40);
await para(N).evaluate((el) => el.scrollIntoView({ block: "center" }));
await page.waitForTimeout(1500);
const before = await st();
await select(N);
const viz = await page.locator('[data-track="visualize"]').first().boundingBox();
await page.mouse.click(viz.x + viz.width / 2, viz.y + viz.height / 2);
pressed = true; pressedAt = Date.now();
log("pressed Visualize");
await page.waitForTimeout(9000); // one sync poll: the tab learns of the newer build
await page.screenshot({ path: `${OUT}/${TAG}-1-running.png` });
// The reader highlights a line while Visualize runs: its save refreshes.
await select(N - 1, 10, 200);
const dot = await page.locator('[data-track^="highlight:"]').first().boundingBox();
await page.mouse.click(dot.x + dot.width / 2, dot.y + dot.height / 2);
log("highlighted a line mid-run");
await page.waitForTimeout(2500);
const mid = await st();
await page.screenshot({ path: `${OUT}/${TAG}-2-highlight-mid-run.png` });
log("mid", JSON.stringify(mid), "loads after press so far:", loadAt);
check("no page load while Visualize runs", loadAt === null);
check("the Visualize card still runs", mid.cards.some((c) => /VISUALIZING/i.test(c)), mid.cards.join("|"));
// The run ends (two mock calls); the held refresh then loads the page.
await page.waitForFunction(() => !!document.querySelector("[data-side-card] img"), null, { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(8000);
const after = await st();
await page.screenshot({ path: `${OUT}/${TAG}-3-after.png` });
log("after", JSON.stringify(after), "load at ms:", loadAt);
check("the visualization is in its card", after.picture && after.cards.some((c) => /VISUALIZATION/i.test(c)), after.cards.join("|"));
check("the held refresh ran once the run ended", loadAt !== null && loadAt > 11000, `load ${loadAt} ms after the press`);
check("the pane stands where it stood", Math.abs(after.top - before.top) < 4, `${before.top} -> ${after.top}`);
await browser.close();
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
