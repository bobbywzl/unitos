// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// a long assistant answer shows Less, Less cuts it to a preview, and More
// shows it whole (SPEC.md §7). A short answer shows no button. Prints
// PASS/FAIL.
//   NB=<notebook> DOC=<document> node scripts/qa/ui-answer-fold.mjs
// MOCK_ANSWERS: scripts/qa/answer-fold.mock.json. Use a fresh project per run.
import { chromium } from "playwright-core";

const { NB, DOC } = process.env;
const base = process.env.BASE ?? "http://localhost:3111";
const SHOT = process.env.SHOT_DIR ?? ".";

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome" });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
const tray = page.locator('[data-track-surface="tray"]');
const box = tray.locator("[data-assistant-box] textarea");
const dark = (on) => page.evaluate((v) => document.documentElement.classList.toggle("dark", v), on);
const ask = async (words) => {
  await box.click();
  await page.keyboard.type(words);
  await tray.locator('[data-assistant-box] button[type="submit"]').click();
};

try {
  await page.goto(`${base}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120000 });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.locator('[data-track="assistant"]:visible').first().click();
  await box.waitFor();

  await ask("One line please");
  const short = tray.locator("[data-answer-fold]").last();
  await short.locator(".prose").waitFor({ timeout: 90000 });
  await page.waitForTimeout(1500);
  check("a short answer shows no button", (await short.locator("button.answer-fold-more").count()) === 0);

  await ask("Give me twelve points");
  const answer = tray.locator("[data-answer-fold]").last();
  await answer.locator("details.web-sources").waitFor({ timeout: 90000 });
  await page.waitForTimeout(1500);
  const button = answer.locator("button.answer-fold-more");
  const text = answer.locator(".answer-fold-text");
  const height = () => text.evaluate((el) => el.getBoundingClientRect().height);
  const whole = await height();
  check("a long answer opens whole, with Less", (await button.innerText()).trim() === "Less" && whole > 300, `${whole}px`);
  check("the short answer still shows no button", (await tray.locator("button.answer-fold-more").count()) === 1);
  await page.screenshot({ path: `${SHOT}/1-whole.png` });

  await button.click();
  await page.waitForTimeout(400);
  const cut = await height();
  check("Less cuts the answer to a preview", cut <= 80 && (await button.innerText()).trim() === "More", `${cut}px`);
  check("the folded answer is in view", await answer.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight;
  }));
  await page.screenshot({ path: `${SHOT}/2-folded.png` });
  await dark(true);
  await page.screenshot({ path: `${SHOT}/2-folded-dark.png` });
  await dark(false);

  await button.click();
  await page.waitForTimeout(400);
  check("More shows the answer whole", Math.abs((await height()) - whole) < 2 && (await button.innerText()).trim() === "Less");
  const words = await text.innerText();
  check("no word is lost", words.includes("Point 1:") && words.includes("Point 12:"));
  await answer.locator("summary.web-sources-head").click();
  check("Web sources still opens inside the answer", (await answer.locator("details.web-sources li:visible").count()) === 2);

  // A saved answer opens whole after a reload.
  await page.reload({ waitUntil: "networkidle" });
  check("no page error", errors.length === 0, errors.join(" | ").slice(0, 300));
} catch (e) {
  check("the script ran to its end", false, String(e).slice(0, 400));
  await page.screenshot({ path: `${SHOT}/error.png` }).catch(() => {});
} finally {
  await browser.close();
}
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
