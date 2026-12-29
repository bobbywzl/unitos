// Version history says every change (SPEC.md §29): the count of a version's
// changes with the arrows, each change in its person's color, every person
// on the version's row.
// Run: node scripts/qa/seed-away.mjs, then
//   NODE_PATH=<playwright's node_modules> node scripts/qa/ui-version-changes.mjs <outDir>
// (app on :3111 with sign-in on: GOOGLE_CLIENT_ID=mock GOOGLE_CLIENT_SECRET=mock SESSION_SECRET=x)
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const [SHOT = "/tmp/version-changes"] = process.argv.slice(2);
const BASE = process.env.BASE ?? "http://localhost:3111";
const PROJECT = "qa-away-project";
mkdirSync(SHOT, { recursive: true });
let failed = 0;
const check = (ok, what) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
const browser = await chromium.launch();
const as = async (who, scheme = "light") => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx.addCookies([
    { name: "dissect-session", value: `qa-away-${who}-session`, url: BASE },
    { name: "dissect-account", value: `qa-away-${who}`, url: BASE },
  ]);
  const page = await ctx.newPage();
  await page.addInitScript((s) => {
    if (s === "dark") localStorage.setItem("theme", "dark");
  }, scheme);
  page.on("pageerror", (e) => check(false, `page error: ${e.message}`));
  return page;
};
const open = async (page, doc) => {
  await page.goto(`${BASE}/n/${PROJECT}?doc=${doc}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
};
const post = (page, path, body) =>
  page.evaluate(
    async ([p, b]) => {
      const res = await fetch(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
      return res.json();
    },
    [path, body],
  );

// Bobby writes a long document and keeps it as a version.
const bobby = await as("bobby");
await open(bobby, "qa-away-doc");
const made = await post(bobby, "/api/documents/blank", { notebookId: PROJECT, title: "Earnings call (QA)" });
const docId = made.id;
check(!!docId, "a blank document");
await open(bobby, docId);
await bobby.locator(".ProseMirror").first().click();
for (let i = 1; i <= 40; i++) {
  await bobby.keyboard.insertText(`Paragraph ${i}. Our investments in computing platforms keep helping the hardware business across every market.`);
  await bobby.keyboard.press("Enter");
}
await bobby.keyboard.insertText("The last paragraph, which nobody changes.");
await bobby.waitForTimeout(4000);
const kept = await post(bobby, `/api/documents/${docId}/versions`, { name: "First draft" });
check(!!kept.id, "the first version is kept");
await bobby.context().close();

// Linda changes words far down the page, and makes words bold.
const linda = await as("linda");
await open(linda, docId);
const paragraph = (page, n) => page.locator(".ProseMirror p", { hasText: `Paragraph ${n}.` }).first();
await paragraph(linda, 30).click();
await linda.keyboard.press("End");
await linda.keyboard.insertText(" Linda adds a sentence here.");
await paragraph(linda, 33).click({ clickCount: 3 });
await linda.keyboard.press("Control+b");
await linda.waitForTimeout(4000);
await linda.context().close();

// Sam removes a paragraph's words and adds a paragraph.
const sam = await as("sam");
await open(sam, docId);
await paragraph(sam, 36).click();
await sam.keyboard.press("End");
await sam.keyboard.press("Enter");
await sam.keyboard.insertText("Sam writes a new paragraph.");
await sam.waitForTimeout(4000);
await sam.context().close();

for (const scheme of ["light", "dark"]) {
  const page = await as("bobby", scheme);
  await open(page, docId);
  await page.locator(".docs-versions-open, [data-track='docs-versions']").first().click();
  await page.waitForSelector(".docs-versions-page .docs-prose p");
  await page.waitForTimeout(800);
  const edits = page.locator("[data-version-edits]");
  check((await edits.getAttribute("data-version-edits")) === "3", `${scheme}: the top bar counts three edits (${await edits.textContent()})`);
  check(/Total: 3 edits/.test((await edits.textContent()) ?? ""), `${scheme}: it reads Total: 3 edits`);
  const names = await page.locator(".docs-versions-tile").first().locator("[data-version-person]").allTextContents();
  check(names.includes("Linda") && names.includes("Sam"), `${scheme}: the version lists Linda and Sam (${names.join(", ")})`);
  const marked = await page.evaluate(() =>
    [...document.querySelectorAll('.docs-versions-page [style*="--docs-change"]')].map((el) => ({
      text: el.textContent.slice(0, 40),
      color: getComputedStyle(el).color,
      at: el.classList.contains("docs-versions-change-at"),
      top: el.getBoundingClientRect().top,
    })),
  );
  const of = (text) => marked.find((m) => m.text.includes(text));
  const lindaAdd = of("Linda adds");
  const lindaBold = of("Paragraph 33");
  const samAdd = of("Sam writes");
  check(!!lindaAdd && !!lindaBold && !!samAdd, `${scheme}: the added words, the bold words, and the new paragraph are marked`);
  check(lindaAdd?.color === lindaBold?.color && lindaAdd?.color !== samAdd?.color, `${scheme}: Linda's changes share a color, Sam's has another (${lindaAdd?.color} / ${samAdd?.color})`);
  check(lindaAdd?.at === true && lindaAdd.top > 60 && lindaAdd.top < 900, `${scheme}: the page opens on the first edit, in view (${Math.round(lindaAdd?.top ?? -1)})`);
  await page.screenshot({ path: `${SHOT}/1-first-edit-${scheme}.png` });
  await page.locator('[data-version-edits] button').nth(1).click();
  await page.waitForTimeout(400);
  check(await page.evaluate(() => document.querySelector(".docs-versions-change-at")?.textContent.includes("Paragraph 33")), `${scheme}: Next edit stands on the bold words`);
  await page.locator('[data-version-edits] button').nth(1).click();
  await page.waitForTimeout(400);
  check(await page.evaluate(() => document.querySelector(".docs-versions-change-at")?.textContent.includes("Sam writes")), `${scheme}: Next edit stands on Sam's paragraph`);
  await page.screenshot({ path: `${SHOT}/2-third-edit-${scheme}.png` });
  await page.locator('[data-version-edits] button').nth(0).click();
  await page.waitForTimeout(300);
  check(await page.evaluate(() => document.querySelector(".docs-versions-change-at")?.textContent.includes("Paragraph 33")), `${scheme}: Previous edit goes back`);
  // The oldest version has nothing before it: no count.
  await page.locator(".docs-versions-pick").last().click();
  await page.waitForTimeout(600);
  check((await page.locator("[data-version-edits]").count()) === 0, `${scheme}: the oldest version shows no count`);
  await page.context().close();
}
await browser.close();
console.log(failed === 0 ? "all checks passed" : `${failed} checks failed`);
process.exit(failed === 0 ? 0 : 1);
