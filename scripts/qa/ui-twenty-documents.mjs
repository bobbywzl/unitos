// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// the assistant over a project of 20 documents (SPEC.md §7). A message
// about all the documents reaches the model with every document whole (the
// mock answers only a prompt that holds every document's mark); the answer
// cites a block of three documents; a press on a chip opens its document
// at the block; a message that names another document by its title reads
// the project too. Prints PASS/FAIL.
//   OUT=<answers file> node scripts/qa/seed-twenty.mjs   (prints NB, DOC, LAST)
//   NB=<project> DOC=<first document> LAST=<last document> node scripts/qa/ui-twenty-documents.mjs
import { chromium } from "playwright-core";

const { NB, DOC, LAST } = process.env;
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
const open = async () => {
  await page.goto(`${base}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.locator('[data-track="assistant"]:visible').first().click();
  await box.waitFor();
};
const ask = async (words) => {
  await box.click();
  await page.keyboard.type(words);
  await tray.locator('[data-assistant-box] button[type="submit"]').click();
};
try {
  await open();
  await ask("Which studies report a fall in recall across all the documents?");
  await tray.getByText("Three studies report a fall in recall").waitFor({ timeout: 120000 });
  await page.waitForTimeout(1500);
  check("the model got every one of the 20 documents whole", (await tray.getByText("does not hold every document").count()) === 0);
  const chips = tray.getByRole("button", { name: "¶", exact: true });
  check("the answer cites a block of three documents", (await chips.count()) === 3, String(await chips.count()));
  check("each point names its document", (await tray.getByText("The fasting study").count()) > 0 && (await tray.getByText("The exercise study").count()) > 0);
  await page.screenshot({ path: `${SHOT}/1-answer-across-20-documents.png` });

  await chips.nth(2).click();
  await page.waitForURL((url) => url.searchParams.get("doc") === LAST, { timeout: 30000 });
  await page.getByText("MARK-D20").first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1200);
  check("a press on a chip opens its document at the block", new URL(page.url()).searchParams.get("doc") === LAST && (await page.getByText("MARK-D20").first().isVisible()));
  await page.screenshot({ path: `${SHOT}/2-chip-opens-the-other-document.png` });

  await open();
  await ask("Does the fasting study agree with this one?");
  await tray.getByText("both report a fall").waitFor({ timeout: 120000 });
  await page.waitForTimeout(1000);
  check("a message that names another document is answered from it", (await tray.getByRole("button", { name: "¶", exact: true }).count()) >= 1);
  await page.screenshot({ path: `${SHOT}/3-named-document.png` });
  check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (err) {
  check("the run finished", false, String(err));
  await page.screenshot({ path: `${SHOT}/failed.png` }).catch(() => {});
}
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
