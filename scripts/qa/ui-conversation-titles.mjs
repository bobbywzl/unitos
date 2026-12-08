// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// the conversations list shows the conversation title (SPEC.md §7). A
// conversation with no title gets one when the list opens; a failed title
// request leaves the first message's words; a new conversation is titled
// after its first answer. Prints PASS/FAIL.
//   NB=<notebook> DOC=<document> node scripts/qa/ui-conversation-titles.mjs
// Before the run: the project holds conversations whose Note.gist is null.
import { chromium } from "playwright-core";

const { NB, DOC } = process.env;
const base = process.env.BASE ?? "http://localhost:3111";
const SHOT = process.env.SHOT_DIR ?? ".";

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));

const tray = page.locator('[data-track-surface="tray"]');
const rows = () => page.locator('[data-track="assistant-conversation-open"] span:first-child').allInnerTexts();

try {
  // The title request fails: the list shows the first message's words.
  await page.route("**/api/assistant/conversation/title", (route) => route.abort());
  await page.goto(`${base}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle" });
  await page.locator('[data-track="assistant"]').first().click();
  await page.locator('[data-track="assistant-conversations"]').click();
  await page.waitForSelector('[data-track="assistant-conversation-open"]');
  await page.waitForTimeout(800);
  const before = await rows();
  check("a failed title request leaves the first message's words", before.some((r) => r.startsWith("so would you say")), before.join(" | "));
  await page.screenshot({ path: `${SHOT}/1-before-first-words.png` });

  // The list opened again: the conversations with an answer get a title.
  await page.unroute("**/api/assistant/conversation/title");
  await page.locator('[data-track="assistant-conversations-back"]').click();
  await page.locator('[data-track="assistant-conversations"]').click();
  await page.waitForFunction(() => document.body.innerText.includes("Why people stay with Google"), null, { timeout: 15000 });
  const after = await rows();
  check("old conversations get a title when the list opens", ["Why people stay with Google", "Points about competition", "Quarterly call on search quality"].every((t) => after.includes(t)), after.join(" | "));
  check("a conversation with no answer keeps its words", after.includes("a question with no answer yet"));
  await page.screenshot({ path: `${SHOT}/2-titles-in-list.png` });

  // A new conversation: titled after its first answer, with no ask from the list.
  await page.locator('[data-track="assistant-new-conversation"]').first().click();
  const ask = tray.locator("textarea").last();
  await ask.fill("Why does Google pay Apple so much for the default slot?");
  await ask.press("Enter");
  await page.waitForTimeout(6000);
  await page.route("**/api/assistant/conversation/title", (route) => route.abort());
  await page.locator('[data-track="assistant-conversations"]').click();
  await page.waitForSelector('[data-track="assistant-conversation-open"]');
  await page.waitForTimeout(800);
  const fresh = await rows();
  check("a new conversation is titled after its first answer", fresh[0] === "Google's default payments", fresh.join(" | "));
  await page.screenshot({ path: `${SHOT}/3-new-conversation-titled.png` });
} catch (e) {
  results.push(`CRASH ${String(e).split("\n")[0]}`);
  await page.screenshot({ path: `${SHOT}/conversation-titles-crash.png` }).catch(() => {});
}
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL") || r.startsWith("CRASH")) ? 1 : 0);
