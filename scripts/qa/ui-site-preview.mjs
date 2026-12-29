// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// a hover on a web link of an answer shows its site preview (SPEC.md §6).
// The server must reach pypi.org and nodejs.org. Prints PASS/FAIL.
//   NB=<notebook> DOC=<document> node scripts/qa/ui-site-preview.mjs
// MOCK_ANSWERS: scripts/qa/site-preview.mock.json.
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
const card = page.locator("[data-site-preview]");
const dark = (on) => page.evaluate((v) => document.documentElement.classList.toggle("dark", v), on);
const away = async () => {
  await page.mouse.move(300, 500);
  await card.waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
};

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
  check("no card before a hover", (await card.count()) === 0);

  // A link in the answer's text.
  const inline = answer.locator("li a", { hasText: "Node.js" }).first();
  await inline.hover();
  await page.waitForTimeout(150);
  check("no card in the first 150 ms", (await card.count()) === 0);
  await card.waitFor({ timeout: 5000 });
  await card.locator(".site-preview-description").waitFor({ timeout: 15000 });
  check("the card shows the page's title", /About Node\.js/.test(await card.locator(".site-preview-title").innerText()));
  check("the card shows the page's description", /JavaScript runtime/.test(await card.locator(".site-preview-description").innerText()));
  check("the card names the site", /nodejs\.org/.test(await card.locator(".site-preview-site").innerText()));
  const linkBox = await inline.boundingBox();
  const cardBox = await card.boundingBox();
  check("the card stands under the link, inside the window", cardBox.y >= linkBox.y + linkBox.height && cardBox.x >= 0 && cardBox.x + cardBox.width <= 1440, JSON.stringify(cardBox));
  check("the card is a link to the page", (await card.getAttribute("href")) === "https://nodejs.org/en/about" && (await card.getAttribute("target")) === "_blank");
  await page.screenshot({ path: `${SHOT}/1-link-in-answer.png` });
  await dark(true);
  await page.screenshot({ path: `${SHOT}/1-link-in-answer-dark.png` });
  await dark(false);

  // The pointer moves onto the card: the card stays.
  await page.mouse.move(cardBox.x + 40, cardBox.y + cardBox.height - 20, { steps: 4 });
  await page.waitForTimeout(600);
  check("the card stays under the pointer", (await card.count()) === 1);
  await away();
  check("the card closes when the pointer leaves", (await card.count()) === 0);

  // A web source.
  await sources.locator("summary").click();
  const source = sources.locator("li a", { hasText: "requests" });
  await source.hover();
  await card.locator(".site-preview-description").waitFor({ timeout: 15000 });
  check("a web source shows its site's name", (await card.locator(".site-preview-site").innerText()).trim() === "PyPI");
  check("the foot shows the host", /pypi\.org/.test(await card.locator(".site-preview-foot").innerText()));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOT}/2-web-source.png` });
  await dark(true);
  await page.screenshot({ path: `${SHOT}/2-web-source-dark.png` });
  await dark(false);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  check("Escape closes the card", (await card.count()) === 0);
  await away();

  // A page the server cannot read: the link's text and the host.
  const dead = sources.locator("li a", { hasText: "cannot be read" });
  await dead.hover();
  await card.waitFor({ timeout: 5000 });
  await card.locator(".site-preview-wait").waitFor({ state: "detached", timeout: 15000 });
  check("an unread page shows the link's text and the host", /cannot be read/.test(await card.locator(".site-preview-title").innerText()) && /unitos-qa-no-such-site\.example/.test(await card.innerText()));
  await page.screenshot({ path: `${SHOT}/3-unread-page.png` });
  await away();

  // A short stop on a link opens nothing.
  await source.hover();
  await page.waitForTimeout(100);
  await page.mouse.move(300, 500);
  await page.waitForTimeout(600);
  check("a pass over a link opens no card", (await card.count()) === 0);
  check("no page error", errors.length === 0, errors.join(" | ").slice(0, 300));
} catch (e) {
  check("the script ran to its end", false, String(e).slice(0, 400));
  await page.screenshot({ path: `${SHOT}/error.png` }).catch(() => {});
} finally {
  await browser.close();
}
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
