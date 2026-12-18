// A command that asks for a change always gets a suggestion (SPEC.md §29),
// in a real browser, on a new blank document: a first answer the check
// drops runs again and the second answer lands; when the check drops the
// second answer too, its change lands for the reader to accept or reject.
//   The app on :3111 with the mock model (scripts/qa/mock-kimi.mjs), sign-in
//   off, MOCK_ANSWERS=<file>: this script writes the file.
//   CHROME=<chrome> MOCK_ANSWERS=<file> node scripts/qa/ui-always-suggest.mjs <notebookId> <outDir>
import { writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
const BASE = process.env.QA_BASE ?? "http://localhost:3111", NB = process.argv[2], OUT = process.argv[3] ?? "scripts/qa/out";
const api = async (p, method = "GET", body) => {
  const r = await fetch(BASE + p, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  return r.json();
};
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};
const id = () => `d${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
const paras = [
  "A default matters because most people never change the settings a device ships with, so the default engine takes most of the queries.",
  "More queries give the engine more data, more data gives better results, and better results bring more queries back to the same engine.",
];
const ids = paras.map(id);
const op = (n, text) => JSON.stringify({ summary: "The suggestion rewrites the selected sentence.", ops: [{ op: "rewrite_block", blockId: ids[n], text, why: "QA: the sentence, reworded." }] });
const dropAll = JSON.stringify({ drop: [{ i: 0, why: "It also changes words the command did not ask to change." }] });
// The first entry that matches answers. Paragraph 2's command ("bolder"):
// both answers are dropped by the check. Paragraph 1's command ("simple"):
// the first answer is dropped, the second stays.
writeFileSync(
  process.env.MOCK_ANSWERS,
  JSON.stringify([
    { match: "Check the edits below[\\s\\S]*QA-WIDE", text: dropAll },
    { match: "Check the edits below", text: JSON.stringify({ drop: [] }) },
    { match: "Suggest edits to the document above[\\s\\S]*bolder", text: op(1, "QA-WIDE More queries make the engine unbeatable.") },
    { match: "An earlier answer to this command landed no suggestion", text: op(0, "People keep the default engine, so it gets most searches.") },
    { match: "Suggest edits to the document above", text: op(0, "QA-WIDE People keep the default engine.") },
  ]),
);
const blank = await api("/api/documents/blank", "POST", { notebookId: NB, title: "Always suggest (QA)" });
const rt = await api(`/api/documents/${blank.id}/rich-text`);
await api(`/api/documents/${blank.id}/rich-text`, "PUT", {
  richText: { type: "doc", content: paras.map((text, i) => ({ type: "paragraph", attrs: { blockId: ids[i] }, content: [{ type: "text", text }] })) },
  rev: rt.rev,
});
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
page.on("pageerror", (e) => check("no page error", false, e.message));
await page.goto(`${BASE}/n/${NB}?doc=${blank.id}`, { waitUntil: "networkidle", timeout: 180000 });
await page.waitForSelector("[data-reader-root] [data-block-id]");
const docText = () => page.evaluate(() => document.querySelector("[data-docs-body]").innerText);

async function command(n, words) {
  const box = await page.locator(`[data-docs-body] [data-block-id="${ids[n]}"]`).boundingBox();
  await page.mouse.click(box.x + 60, box.y + 10, { clickCount: 3 });
  await page.waitForSelector('[data-selection-popover] [data-track="assistant"]', { timeout: 15000 });
  await page.locator('[data-selection-popover] [data-track="assistant"]').first().click();
  await page.waitForSelector("[data-assistant-bar] textarea");
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
  await page.waitForSelector(`[data-docs-body] [data-block-id="${ids[n]}"] ins[data-author^="assistant-"]`, { timeout: 90000 }).catch(() => null);
  await page.waitForTimeout(2500);
  return page.evaluate(() => document.body.innerText);
}

const first = await command(0, "make this sentence simple");
check("The second answer lands after the check drops the first", (await docText()).includes("so it gets most searches"), (await docText()).slice(0, 200));
check("The dropped first answer is not in the document", !(await docText()).includes("QA-WIDE"));
check("The card never says no suggestion landed", !/No suggestion landed|No change to suggest/.test(first), first.match(/No (suggestion landed|change to suggest)[^\n]*/)?.[0] ?? "");
await page.screenshot({ path: `${OUT}/1-second-answer-lands.png` });
await page.keyboard.press("Escape");
await page.waitForTimeout(500);

const second = await command(1, "make it bolder");
check("A change the check dropped twice still lands as a suggestion", (await docText()).includes("unbeatable"), (await docText()).slice(0, 400));
check("The card never says no suggestion landed (2)", !/No suggestion landed|No change to suggest/.test(second), second.match(/No (suggestion landed|change to suggest)[^\n]*/)?.[0] ?? "");
check("It is a suggestion by the assistant, to accept or reject", (await page.locator('[data-docs-body] ins[data-author^="assistant-"]').count()) > 0);
await page.screenshot({ path: `${OUT}/2-kept-for-the-reader.png` });
await browser.close();
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
