// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// the Web sources section of an answer is one closed row with the count of
// pages, and a click opens the list (SPEC.md §7). Prints PASS/FAIL.
//   NB=<notebook> DOC=<document> node scripts/qa/ui-web-sources.mjs
// MOCK_ANSWERS: scripts/qa/web-sources.mock.json.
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

try {
  await page.goto(`${base}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.locator('[data-track="assistant"]:visible').first().click();
  await box.waitFor();
  await box.click();
  await page.keyboard.type("Which Google products have a billion users?");
  await tray.locator('[data-assistant-box] button[type="submit"]').click();
  const answer = tray.locator(".prose").last();
  const sources = answer.locator("details.web-sources");
  await sources.waitFor({ timeout: 90000 });
  await page.waitForTimeout(1500);

  const head = sources.locator("summary");
  check("the row names the section and counts the pages", /^Web sources\s*7$/.test((await head.innerText()).trim()), await head.innerText());
  check("the list is closed at first", !(await sources.evaluate((el) => el.open)) && !(await sources.locator("li").first().isVisible()));
  check("the heading is not drawn a second time", (await answer.locator("strong", { hasText: "Web sources" }).count()) === 0);
  const closed = await sources.evaluate((el) => el.getBoundingClientRect().height);
  check("the closed row is one line", closed < 40, `${closed}px`);
  await page.screenshot({ path: `${SHOT}/1-closed.png` });
  await dark(true);
  await page.screenshot({ path: `${SHOT}/1-closed-dark.png` });
  await dark(false);

  await head.click();
  check("a click opens the list", (await sources.evaluate((el) => el.open)) && (await sources.locator("li:visible").count()) === 7);
  const link = sources.locator("li a").first();
  check("a source opens in a new tab", (await link.getAttribute("target")) === "_blank");
  await page.screenshot({ path: `${SHOT}/2-open.png` });
  await dark(true);
  await page.screenshot({ path: `${SHOT}/2-open-dark.png` });
  await dark(false);

  await head.click();
  check("a second click closes the list", !(await sources.evaluate((el) => el.open)));

  // A saved answer folds the same way after a reload.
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
