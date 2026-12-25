// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// an assistant answer in short bullets and a longer answer (paragraphs, a
// numbered list, a table, a heading) both draw with a line height of at
// least 1.5 on every line of text. Prints PASS/FAIL.
//   NB=<notebook> DOC=<document> node scripts/qa/ui-bullet-answers.mjs
// MOCK_ANSWERS: scripts/qa/bullet-answers.mock.json.
import { chromium } from "playwright-core";

const { NB, DOC } = process.env;
const base = process.env.BASE ?? "http://localhost:3111";
const SHOT = process.env.SHOT_DIR ?? ".";

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome" });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const tray = page.locator('[data-track-surface="tray"]');
const box = tray.locator("[data-assistant-box] textarea");

/** Every element of an answer that holds text of its own, with its line height over its font size. */
const lineHeights = (root) =>
  root.evaluate((el) => {
    const out = [];
    for (const node of el.querySelectorAll(".prose *")) {
      const own = [...node.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim() !== "");
      if (!own || node.closest("a[data-block-chip], sup, code")) continue;
      const style = getComputedStyle(node);
      const size = parseFloat(style.fontSize);
      const height = style.lineHeight === "normal" ? size * 1.2 : parseFloat(style.lineHeight);
      out.push({ tag: node.tagName.toLowerCase(), ratio: Math.round((height / size) * 100) / 100 });
    }
    return out;
  });

const ask = async (words, count) => {
  await box.fill(words);
  await box.press("Enter");
  await page.waitForFunction((n) => document.querySelectorAll('[data-track-surface="tray"] .group\\/answer .prose').length >= n, count, { timeout: 60000 });
  await page.waitForTimeout(1500);
};

try {
  await page.goto(`${base}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.locator('[data-track="assistant"]:visible').first().click();
  await box.waitFor();

  await ask("Why does the memo say the share is fragile?", 1);
  const bullets = tray.locator(".group\\/answer .prose").last();
  check("the answer draws as bullets", (await bullets.locator("ul > li").count()) === 4);
  const first = await lineHeights(bullets);
  const lowFirst = first.filter((l) => l.ratio < 1.5);
  check("every line of the bullets is at least 1.5", first.length > 0 && lowFirst.length === 0, JSON.stringify(lowFirst.length ? lowFirst : first.slice(0, 3)));
  const gaps = await bullets.evaluate((el) => {
    const items = [...el.querySelectorAll("ul > li")].map((li) => li.getBoundingClientRect());
    return items.slice(1).map((r, i) => Math.round(r.top - items[i].bottom));
  });
  check("bullets stand apart", gaps.every((g) => g >= 6), JSON.stringify(gaps));
  await page.screenshot({ path: `${SHOT}/1-bullets.png` });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: `${SHOT}/1-bullets-dark.png` });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await ask("expand", 2);
  const long = tray.locator(".group\\/answer .prose").last();
  const second = await lineHeights(long);
  const lowSecond = second.filter((l) => l.ratio < 1.5);
  check("every line of the longer answer is at least 1.5", second.length > 0 && lowSecond.length === 0, JSON.stringify(lowSecond.length ? lowSecond : [...new Set(second.map((l) => l.tag))]));
  await long.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOT}/2-expanded.png` });
} catch (error) {
  check("run", false, String(error).slice(0, 300));
  await page.screenshot({ path: `${SHOT}/error.png` }).catch(() => {});
}
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
