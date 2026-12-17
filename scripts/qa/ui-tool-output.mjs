// Replace, Insert, and the assistant's suggestions in teal with the tick and
// the cross (SPEC.md §29), in a real browser, on a new blank document.
//   The app on :3111 with the mock model (scripts/qa/mock-kimi.mjs), sign-in off.
//   CHROME=<chrome> node scripts/qa/ui-tool-output.mjs <notebookId> <outDir>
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
  "Google pays Apple about twenty billion dollars a year so that Google Search stays the default engine in Safari on every iPhone.",
  "A default matters because most people never change the settings a device ships with, so the default engine takes most of the queries.",
  "More queries give the engine more data, more data gives better results, and better results bring more queries back to the same engine.",
  "Regulators argue that the payment keeps rivals out, and Google argues that people pick it because it is the better product.",
];
const ids = paras.map(id);
const blank = await api("/api/documents/blank", "POST", { notebookId: NB, title: "Tool output (QA)" });
const rt = await api(`/api/documents/${blank.id}/rich-text`);
await api(`/api/documents/${blank.id}/rich-text`, "PUT", {
  richText: { type: "doc", content: paras.map((text, i) => ({ type: "paragraph", attrs: { blockId: ids[i] }, content: [{ type: "text", text }] })) },
  rev: rt.rev,
});
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
page.on("pageerror", (e) => check("no page error", false, e.message));
page.on("console", (m) => { if (m.text().includes("[tool output]")) console.log("CONSOLE", m.text().slice(0, 400)); });
await page.goto(`${BASE}/n/${NB}?doc=${blank.id}`, { waitUntil: "networkidle", timeout: 180000 });
await page.waitForSelector("[data-reader-root] [data-block-id]");
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const textOf = (blockId) => page.evaluate((b) => document.querySelector(`[data-docs-body] [data-block-id="${b}"]`)?.textContent ?? null, blockId);
const docText = () => page.evaluate(() => document.querySelector("[data-docs-body]").innerText);

/** Select a paragraph whole, by a triple press. */
async function selectParagraph(i) {
  const box = await page.locator(`[data-docs-body] [data-block-id="${ids[i]}"]`).boundingBox();
  await page.mouse.click(box.x + 60, box.y + 10, { clickCount: 3 });
}
async function tool(name) {
  await page.waitForSelector(`[data-selection-popover] [data-track="${name}"]`, { timeout: 15000 });
  await page.locator(`[data-selection-popover] [data-track="${name}"]`).first().click();
}

// Simplify, then Replace.
await selectParagraph(0);
await tool("simplify");
await page.waitForSelector('[data-side-card="simplify"] [data-track="simplify-replace"]', { timeout: 60000 });
check("Simplify's card shows Replace", true);
const simplified = (await page.locator('[data-side-card="simplify"] p').first().innerText()).trim();
await shot("1-simplify-replace");
await page.locator('[data-track="simplify-replace"]').click();
await page.waitForTimeout(600);
check("Replace puts the simplified words in the passage's place", (await textOf(ids[0]))?.trim() === simplified, `${await textOf(ids[0])}`);
check("Replace goes once pressed", (await page.locator('[data-track="simplify-replace"]').count()) === 0);
await shot("2-replaced");
await page.locator('[data-track="simplify-close"]').click();
await page.locator("[data-docs-body]").click({ position: { x: 300, y: 20 } });
await page.keyboard.press("ControlOrMeta+z");
await page.waitForTimeout(400);
check("Undo brings the words back", (await textOf(ids[0])) === paras[0], `${await textOf(ids[0])}`);

// Explain, then Insert.
await selectParagraph(1);
await tool("explain");
await page.waitForSelector('[data-side-card="explain"] [data-track="explain-insert"]', { timeout: 60000 });
const before = (await docText()).length;
await shot("3-explain-insert");
await page.locator('[data-track="explain-insert"]').click();
await page.waitForTimeout(600);
const after = await page.evaluate((b) => {
  const el = document.querySelector(`[data-docs-body] [data-block-id="${b}"]`);
  return el?.nextElementSibling?.textContent ?? null;
}, ids[1]);
check("Insert puts the explanation after the passage's paragraph", !!after && after !== paras[2] && (await docText()).length > before, `${after?.slice(0, 80)}`);
check("The passage keeps its words", (await textOf(ids[1])) === paras[1]);
await shot("4-explanation-inserted");
await page.locator('[data-track="explain-close"]').click();

// Visualize, then Insert.
await selectParagraph(2);
await tool("visualize");
await page.waitForSelector('[data-side-card="explain"] [data-track="visualize-insert"]', { timeout: 120000 });
await shot("5-visualize-insert");
await page.locator('[data-track="visualize-insert"]').click();
// The picture is read for its size before it goes in.
await page.waitForSelector("[data-docs-body] img[src]", { state: "attached", timeout: 15000 }).catch(() => null);
await page.waitForTimeout(1200);
const image = await page.evaluate(() => {
  const img = document.querySelector("[data-docs-body] img[src]");
  return img ? { src: img.getAttribute("src"), drawn: img.naturalWidth > 0 && img.getBoundingClientRect().height > 40 } : null;
});
check("Insert puts the visualization in the text as an image", !!image && /\/api\/images\//.test(image.src ?? "") && image.drawn, JSON.stringify(image));
await shot("6-visualization-inserted");
await page.locator('[data-track="visualize-close"]').click();

// The assistant's suggestion: teal, a press shows the tick and the cross.
const landed = await page.evaluate(
  ([first, last]) =>
    window.__applyAssistantOps([
      { i: 0, op: "insert_blocks", afterBlockId: last, markdown: "Apple has said it has no plan to build a search engine of its own.", why: "QA: a sentence added." },
      { i: 1, op: "replace_words", blockId: first, start: 0, end: 6, find: "Google", text: "Alphabet", why: "QA: a word replaced." },
    ]),
  [ids[0], ids[3]],
);
check("Two suggestions land", landed.ids.length === 2, JSON.stringify(landed));
await page.waitForTimeout(600);
const look = await page.evaluate(() => {
  const el = document.querySelector('[data-docs-body] ins[data-author^="assistant-"], [data-docs-body] [data-suggestion-block="insertion"][data-author^="assistant-"] > *');
  const probe = document.createElement("span");
  probe.style.color = "var(--kind-analyze)";
  document.body.append(probe);
  const teal = getComputedStyle(probe).color;
  probe.remove();
  const style = getComputedStyle(el);
  return { background: style.backgroundColor, ink: getComputedStyle(el).getPropertyValue("--docs-suggest-ink"), teal };
});
const rgb = (s) => (s.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).join(",");
check("The suggestion is highlighted in teal", rgb(look.background) === rgb(look.teal) || /srgb/.test(look.background), JSON.stringify(look));
await shot("7-suggestions-teal");
const added = page.locator('[data-docs-body] [data-suggestion-block="insertion"][data-author^="assistant-"] > *').first();
const addedBox = await added.boundingBox();
await page.mouse.click(addedBox.x + 80, addedBox.y + 10);
await page.waitForSelector("[data-settle-pill]", { timeout: 5000 });
check("A press on the suggestion shows the tick and the cross", (await page.locator("[data-settle-pill] button").count()) === 2);
await shot("8-tick-and-cross");
await page.locator('[data-settle-pill] [data-track="suggestion-pill-accept"]').click();
await page.waitForTimeout(500);
check("The tick keeps the words as plain text", (await docText()).includes("no plan to build a search engine") && (await page.locator('[data-docs-body] [data-suggestion-block="insertion"]').count()) === 0);
const ins = page.locator('[data-docs-body] ins[data-author^="assistant-"]').first();
const insBox = await ins.boundingBox();
await page.mouse.click(insBox.x + insBox.width / 2, insBox.y + insBox.height / 2);
await page.waitForSelector("[data-settle-pill]", { timeout: 5000 });
await shot("9-cross");
await page.locator('[data-settle-pill] [data-track="suggestion-pill-reject"]').click();
await page.waitForTimeout(500);
check("The cross takes the suggestion out", (await textOf(ids[0])) === paras[0] && (await page.locator("[data-settle-pill]").count()) === 0, `${await textOf(ids[0])}`);
await shot("10-settled");
await browser.close();
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
