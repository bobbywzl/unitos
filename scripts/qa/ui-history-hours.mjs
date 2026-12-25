// History's hours and the change bars (SPEC.md §12).
// Run: node scripts/qa/seed-away.mjs, then
//   NODE_PATH=<playwright's node_modules> node scripts/qa/ui-history-hours.mjs <outDir>
// (app on :3111 with sign-in on: GOOGLE_CLIENT_ID=mock GOOGLE_CLIENT_SECRET=mock SESSION_SECRET=x)
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
const { chromium } = createRequire(import.meta.url)("playwright");
const [SHOT = "/tmp/history-hours"] = process.argv.slice(2);
const BASE = process.env.BASE ?? "http://localhost:3111";
const PROJECT = "qa-away-project";
mkdirSync(SHOT, { recursive: true });
const db = new PrismaClient();
let failed = 0;
const check = (ok, what) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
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
/** Each bar with the box of what stands beside it. */
const bars = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".away-bar")].map((bar) => {
      const r = bar.getBoundingClientRect();
      return { name: bar.dataset.tip, top: r.top, bottom: r.bottom, left: r.left, height: r.height };
    }),
  );
const box = (page, selector) =>
  page.evaluate((s) => {
    const r = document.querySelector(s)?.getBoundingClientRect();
    return r ? { top: r.top, bottom: r.bottom, height: r.height } : null;
  }, selector);
const near = (a, b) => Math.abs(a - b) <= 1;
const beside = (list, target) => list.find((b) => target && near(b.top, target.top) && near(b.bottom, target.bottom));

// ── The reader: Bobby is back after two hours ──
for (const scheme of ["light", "dark"]) {
  const page = await as("bobby", scheme);
  await open(page, "qa-away-doc");
  const list = await bars(page);
  check(list.length === 5, `${scheme}: five bars (${list.length})`);
  check(new Set(list.map((b) => Math.round(b.left))).size === 1, `${scheme}: the bars stand in one column`);
  // One changed line of a five-line paragraph: one line tall.
  const line = await page.evaluate(() => {
    const p = document.querySelector('[data-block-id="qa-away-b1"]');
    const text = p.firstChild;
    const range = document.createRange();
    const at = p.textContent.indexOf("Distribution");
    range.setStart(text, at);
    range.setEnd(text, at + 5);
    const r = range.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, height: r.height, block: p.getBoundingClientRect().height };
  });
  const lineBar = beside(list, line);
  check(!!lineBar && lineBar.name === "Linda", `${scheme}: Linda's bar is as tall as the changed line (${line.height}px of ${line.block}px)`);
  const added = await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('[data-block-id="qa-away-b2"]'));
    const r = range.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  });
  check(beside(list, added)?.name === "Linda", `${scheme}: an added line's bar is as tall as the line`);
  check(beside(list, await box(page, '[data-block-id="qa-away-b3"]'))?.name === "Linda", `${scheme}: the picture's bar is as tall as the picture`);
  check(beside(list, await box(page, '[data-block-id="qa-away-b6"]'))?.name === "Sam", `${scheme}: the table's bar is as tall as the table`);
  const colors = await page.evaluate(() => [...new Set([...document.querySelectorAll(".away-bar")].map((b) => `${b.dataset.tip}:${b.style.background}`))]);
  check(colors.length === 2, `${scheme}: one color per collaborator (${colors.join(", ")})`);
  await page.screenshot({ path: `${SHOT}/1-bars-${scheme}.png` });
  await page.locator(".away-bar").nth(2).hover();
  await page.waitForTimeout(700);
  check((await page.locator("[role=tooltip]").first().textContent().catch(() => "")) === "Linda" || (await page.getByText("Linda", { exact: true }).count()) > 0, `${scheme}: the bar's tooltip is the name`);
  await page.screenshot({ path: `${SHOT}/2-bar-name-${scheme}.png` });
  await page.locator('[data-block-id="qa-away-b6"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOT}/3-table-bar-${scheme}.png` });

  // ── History: by the hour ──
  await page.locator('[data-track="history"]').first().click();
  await page.waitForSelector("[data-history-panel]");
  await page.waitForTimeout(500);
  const hours = page.locator("[data-history-hour]");
  check((await hours.count()) >= 4, `${scheme}: History lists hours (${await hours.count()})`);
  check((await hours.nth(0).locator("> button").getAttribute("aria-expanded")) === "true", `${scheme}: the newest hour is open`);
  check((await hours.nth(1).locator("> button").getAttribute("aria-expanded")) === "false", `${scheme}: an older hour is folded`);
  check((await page.locator('[data-track^="history-scope"]').count()) === 0, `${scheme}: no All / This document switch`);
  const firstHour = await hours.nth(0).locator("> button").textContent();
  check(/6 changes/.test(firstHour ?? ""), `${scheme}: the hour counts its changes (${firstHour})`);
  check((await hours.nth(0).locator("> button [data-tip]").count()) === 2, `${scheme}: the hour shows its two people`);
  check((await hours.nth(0).locator("[data-history-row]").count()) === 6, `${scheme}: the open hour shows its six rows, both documents`);
  await page.screenshot({ path: `${SHOT}/4-history-hours-${scheme}.png` });
  await hours.nth(2).locator("> button").click();
  await page.waitForTimeout(300);
  await hours.nth(2).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOT}/5-history-older-hour-${scheme}.png` });
  await page.context().close();
}

// ── A change made during the visit draws no bar ──
{
  const linda = await as("linda");
  await open(linda, "qa-away-doc");
  const status = await linda.evaluate(async () => {
    const res = await fetch("/api/blocks/qa-away-b8", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Linda changed this line during Bobby's visit." }),
    });
    return res.status;
  });
  check(status === 200, `Linda edits a line now (${status})`);
  const page = await as("bobby");
  await open(page, "qa-away-doc");
  check((await page.locator('[data-block-id="qa-away-b8"]').textContent())?.includes("during Bobby"), "Bobby sees the line");
  check((await bars(page)).length === 5, "the live change draws no bar");
  // Linda, who was here all along, sees none.
  await open(linda, "qa-away-doc");
  check((await bars(linda)).length === 0, "Linda sees no bars");
  await linda.context().close();
  await page.context().close();
}

// ── The page editor: Linda types while Bobby is away ──
{
  const bobby = await as("bobby");
  await open(bobby, "qa-away-doc");
  const made = await bobby.evaluate(async (notebookId) => {
    const res = await fetch("/api/documents/blank", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notebookId, title: "Plan (QA)" }),
    });
    return res.json();
  }, PROJECT);
  const docId = made.id ?? made.documentId ?? made.document?.id;
  check(!!docId, `a blank document (${JSON.stringify(made).slice(0, 80)})`);
  await open(bobby, docId);
  await bobby.locator(".ProseMirror").first().click();
  await bobby.keyboard.type("Bobby wrote the first line.");
  await bobby.keyboard.press("Enter");
  await bobby.keyboard.type("Bobby wrote the second line, which Linda changes later on.");
  await bobby.waitForTimeout(4000);
  await bobby.context().close();

  const linda = await as("linda");
  await open(linda, docId);
  const prose = linda.locator(".ProseMirror").first();
  await prose.click();
  await linda.keyboard.press("Control+End");
  await linda.keyboard.type(" Linda adds these words.");
  await linda.keyboard.press("Enter");
  await linda.keyboard.type("A new line by Linda.");
  await linda.keyboard.press("Enter");
  await linda.keyboard.press("Control+Alt+1");
  await linda.keyboard.type("A heading by Linda");
  await linda.waitForTimeout(5000);
  await linda.context().close();
  const lindas = await db.blockEdit.updateMany({ where: { documentId: docId, userId: "qa-away-linda" }, data: { createdAt: ago(60) } });
  check(lindas.count >= 3, `Linda's edits are stored (${lindas.count})`);
  await db.blockEdit.updateMany({ where: { documentId: docId, userId: "qa-away-bobby" }, data: { createdAt: ago(180) } });
  await db.notebookVisit.updateMany({ where: { notebookId: PROJECT, userId: "qa-away-bobby" }, data: { seenAt: ago(120) } });

  for (const scheme of ["light", "dark"]) {
    const page = await as("bobby", scheme);
    await open(page, docId);
    const list = await bars(page);
    check(list.length === 3 && list.every((b) => b.name === "Linda"), `page editor ${scheme}: three bars, Linda's (${list.length})`);
    const lines = await page.evaluate(() =>
      [...document.querySelectorAll(".ProseMirror [data-block-id]")].map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getBoundingClientRect();
        return { text: el.textContent, top: r.top, bottom: r.bottom, height: r.height };
      }),
    );
    for (const text of ["A new line by Linda.", "A heading by Linda"]) {
      const line = lines.find((l) => l.text === text);
      check(!!beside(list, line), `page editor ${scheme}: "${text}" has a bar as tall as its line (${line?.height}px)`);
    }
    const heights = list.map((b) => Math.round(b.height));
    check(new Set(heights).size > 1, `page editor ${scheme}: the heading's bar is taller than a text line's (${heights.join(", ")})`);
    check(!lines.some((l) => l.text === "Bobby wrote the first line." && beside(list, l)), `page editor ${scheme}: Bobby's own line has no bar`);
    await page.screenshot({ path: `${SHOT}/6-page-editor-${scheme}.png` });
    await page.context().close();
  }

  // ── The next visit, after a time away with no changes, draws none ──
  await db.notebookVisit.updateMany({ where: { notebookId: PROJECT, userId: "qa-away-bobby" }, data: { seenAt: ago(30) } });
  const page = await as("bobby");
  await open(page, docId);
  check((await bars(page)).length === 0, "the next visit draws no bars");
  await page.context().close();
}

await browser.close();
await db.$disconnect();
console.log(failed === 0 ? "all checks passed" : `${failed} checks failed`);
process.exit(failed === 0 ? 0 : 1);
