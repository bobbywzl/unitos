// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// a web turn Claude's API paused runs on to its answer (SPEC.md §7,
// lib/derive/paused-turn.ts). Start the mock with MOCK_CLAUDE_PAUSE=done
// (the turn pauses after the search's result) or MOCK_CLAUDE_PAUSE=pending
// (before it), and the app with ANTHROPIC_API_KEY=mock. Prints PASS/FAIL.
//   NB=<notebook> DOC=<document> node scripts/qa/ui-paused-answer.mjs
// MOCK_ANSWERS: "explain every detail" answers with "isomorphic to a group of permutations".
import { chromium } from "playwright-core";

const { NB, DOC } = process.env;
const base = process.env.BASE ?? "http://localhost:3111";
const SHOT = process.env.SHOT_DIR ?? ".";

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome" });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
const tray = page.locator('[data-track-surface="tray"]');
const box = tray.locator("[data-assistant-box] textarea");
try {
  await page.goto(`${base}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.locator('[data-track="assistant"]:visible').first().click();
  await box.waitFor();
  await box.click();
  await page.keyboard.type("explain every detail of cayley's thm");
  await tray.locator('[data-assistant-box] button[type="submit"]').click();
  await tray.getByText("then write the full explanation").waitFor({ timeout: 60000 });
  check("the opening line shows", true);
  const answered = await tray
    .getByText("isomorphic to a group of permutations")
    .waitFor({ timeout: 60000 })
    .then(() => true, () => false);
  check("the answer follows the opening line", answered);
  await page.waitForTimeout(1500);
  const text = await tray.locator(".prose").last().innerText();
  check("the answer starts a paragraph of its own", !/explanation\.\S/.test(text), text.slice(0, 140));
  check("no failure line", !/did not finish|failed/i.test(text));
  check("no errors on the page", errors.length === 0, errors.slice(0, 3).join(" ; "));
  await page.screenshot({ path: `${SHOT}/1-answer-after-pause.png` });
} catch (err) {
  check("the run finished", false, String(err));
  await page.screenshot({ path: `${SHOT}/failure.png` }).catch(() => {});
}
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
