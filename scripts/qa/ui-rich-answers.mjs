// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// what an answer draws beyond words (SPEC.md §7). A formula draws with
// KaTeX, a price stays a price, a fenced block is a code box with syntax
// colors and Copy, a link opens in a new tab, and an svg block is a picture.
// Prints PASS/FAIL.
//   NB=<notebook> DOC=<document> node scripts/qa/ui-rich-answers.mjs
// MOCK_ANSWERS: scripts/qa/rich-answers.mock.json.
import { chromium } from "playwright-core";

const { NB, DOC } = process.env;
const base = process.env.BASE ?? "http://localhost:3111";
const SHOT = process.env.SHOT_DIR ?? ".";

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome" });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2, permissions: ["clipboard-read", "clipboard-write"] });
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
  await page.keyboard.type("Show me everything");
  await tray.locator('[data-assistant-box] button[type="submit"]').click();
  const answer = tray.locator(".prose").last();
  await answer.locator(".md-picture img").waitFor({ timeout: 90000 });
  await answer.locator(".code-box .hljs-keyword").first().waitFor({ timeout: 30000 });
  await answer.locator(".katex").first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1200);

  check("a formula in a sentence draws with KaTeX", (await answer.locator(".md-math .katex").count()) === 1);
  check("a formula on its own lines draws as display math", (await answer.locator(".md-math-display .katex-display").count()) === 1);
  const words = await answer.innerText();
  check("a price stays a price", words.includes("costs $5 and a pass $10"));
  check("no raw TeX shows", !/\\frac|\\sum|\$\$/.test(words.replace(/[\s\S]*?costs \$5 and a pass \$10/, "")) && (await answer.locator("code", { hasText: "umath:" }).count()) === 0);
  check("the code box names its language", (await answer.locator(".code-box-head span").innerText()) === "python");
  check("the code has syntax colors", (await answer.locator(".code-box .hljs-keyword").count()) >= 3 && (await answer.locator(".code-box .hljs-comment").count()) === 1);
  check("inline code stays inline code", (await answer.locator("p code", { hasText: /^lr$/ }).count()) === 1);
  await answer.locator(".code-box-copy").click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check("Copy copies the code", copied.startsWith("import numpy as np") && copied.trimEnd().endsWith("return theta - lr * grad"), copied.slice(0, 60));
  const link = answer.locator('a[href="https://en.wikipedia.org/wiki/Gradient_descent"]');
  check("a link opens in a new tab", (await link.getAttribute("target")) === "_blank");
  const pic = await answer.locator(".md-picture img").evaluate((img) => ({ w: img.naturalWidth, h: img.naturalHeight, shown: img.getBoundingClientRect().width }));
  check("the svg block draws as a picture", pic.w > 0 && pic.shown > 100, JSON.stringify(pic));
  check("no svg source shows", !words.includes("<svg") && !words.includes("viewBox"));
  const wide = await answer.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  check("the answer does not scroll sideways", wide);

  await answer.locator(".md-math").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOT}/1-formulas-and-code.png` });
  await dark(true);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOT}/1-formulas-and-code-dark.png` });
  await dark(false);
  await answer.locator(".md-picture").scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOT}/2-link-and-picture.png` });
  await dark(true);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOT}/2-link-and-picture-dark.png` });
  await dark(false);

  await answer.locator(".md-picture").click();
  await page.waitForTimeout(600);
  check("a click opens the picture large", await page.locator('[role="dialog"] figure img').isVisible());
  await page.screenshot({ path: `${SHOT}/3-picture-large.png` });
  await page.keyboard.press("Escape");

  check("no errors on the page", errors.length === 0, errors.slice(0, 3).join(" ; "));
} catch (err) {
  check("run", false, String(err).slice(0, 400));
  await page.screenshot({ path: `${SHOT}/fail.png` });
}
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
