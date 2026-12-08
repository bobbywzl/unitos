// UI verification for Extract from the sidebar assistant (SPEC.md §7): a
// message that asks for an extraction gets the card under the answer; No
// drops it; Extract runs with the progress card and the extraction becomes a
// new document of the project, which the card opens.
//
// Usage: NB=<notebook> A=<article> CHROME=<chromium>
//   node scripts/qa/ui-assistant-extract.mjs
// Expects scripts/qa/mock-kimi.mjs with MOCK_ANSWERS that answer a message
// with "Pull out every passage about default deals" with an extract action
// of scope document, and one with "Collect what all the documents say about
// revenue" with an extract action of scope project; MOCK_KIMI_DELAY_MS
// holds the run so the progress card shows. The server on :3111.
// Screenshots land in SHOT_DIR.
import { chromium } from "playwright-core";

const { NB, A } = process.env;
const SHOT = process.env.SHOT_DIR ?? ".";
const base = `http://localhost:${process.env.PORT ?? "3111"}`;
const results = [];
const check = (n, ok, d = "") => { results.push(`${ok ? "PASS" : "FAIL"} ${n}${d ? " — " + d : ""}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
const box = () => page.locator('textarea[placeholder^="Ask"]').first();
const tray = async () => { if (!(await box().count())) { await page.locator('[data-track="assistant"]').first().click(); await page.waitForTimeout(1500); } };
const card = () => page.locator('[data-track-surface="assistant-extract"]').last();
async function ask(words) {
  const b = box(); await b.click(); await b.fill(words); await page.keyboard.press("Enter");
  await card().waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);
}
try {
  await page.goto(`${base}/n/${NB}?doc=${A}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500); await tray();

  // The ask, then No.
  await ask("Pull out every passage about default deals");
  check("the card asks before anything runs", (await card().getByText("What does the memo say about default deals?").count()) === 1 && (await card().locator('[data-track="assistant-extract-run"]').count()) === 1);
  check("the answer shows no JSON", (await page.getByText('"type"', { exact: false }).count()) === 0);
  await page.screenshot({ path: `${SHOT}/1-assistant-asks.png` });
  await card().locator('[data-track="assistant-extract-no"]').click();
  await page.waitForTimeout(400);
  check("No drops the card", (await page.locator('[data-track-surface="assistant-extract"]').count()) === 0);

  // The ask, then Extract on this page.
  await ask("Pull out every passage about default deals, please");
  await card().locator('[data-track="assistant-extract-run"]').click();
  await page.waitForTimeout(1200);
  check("the run shows the progress card", (await card().getByText("Stop", { exact: false }).count()) > 0);
  await page.screenshot({ path: `${SHOT}/2-extract-running.png` });
  const open = card().locator('[data-track="assistant-extract-open"]');
  await open.waitFor({ timeout: 120000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOT}/3-extract-done.png` });
  await open.click();
  await page.waitForURL((url) => url.searchParams.get("doc") !== A, { timeout: 30000 });
  await page.waitForTimeout(3500);
  check("the new document opens with the question as its title", (await page.getByText("What does the memo say about default deals?").count()) > 0);
  await page.screenshot({ path: `${SHOT}/4-new-document.png` });

  // The project's extraction.
  await page.goto(`${base}/n/${NB}?doc=${A}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500); await tray();
  await ask("Collect what all the documents say about revenue");
  check("the project's card names the project", (await card().getByText("Project", { exact: false }).count()) > 0);
  await page.screenshot({ path: `${SHOT}/5-project-asks.png` });
  await card().locator('[data-track="assistant-extract-run"]').click();
  const open2 = card().locator('[data-track="assistant-extract-open"]');
  await open2.waitFor({ timeout: 120000 });
  await open2.click();
  await page.waitForURL((url) => url.searchParams.get("doc") !== A, { timeout: 30000 });
  await page.waitForTimeout(3500);
  check("the project's new document opens", (await page.getByText("What do the documents say about revenue?").count()) > 0);
  await page.screenshot({ path: `${SHOT}/6-project-new-document.png` });
} catch (err) {
  check("run", false, String(err).slice(0, 400));
  await page.screenshot({ path: `${SHOT}/failure.png` }).catch(() => {});
}
check("no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
await browser.close();
console.log(results.join("\n"));
if (results.some((r) => r.startsWith("FAIL"))) process.exit(1);
