// The assistant's box keeps the command while it runs, and the chat card
// takes the height its answer needs (SPEC.md §6, §29).
//   MOCK_KIMI_DELAY_MS=5000, MOCK_ANSWERS with a long reply for "renewable"
//   and one for "how long are they" first; a fresh project per run.
//   CHROME=<chrome> node scripts/qa/ui-assistant-box-chat.mjs <notebookId> <outDir>
import { chromium } from "playwright-core";
const BASE = "http://localhost:3111", NB = process.argv[2], OUT = process.argv[3];
const api = async (p, method = "GET", body) => {
  const r = await fetch(BASE + p, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  return r.json();
};
const id = () => `d${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
const filler = "We are also making long-term investments in our offices and data centers around the country. Last month, we announced the purchase of a building, and we broke ground on two new data centers, which will have a big economic impact on the local economies.";
const paras = [filler, filler, filler, filler, "In 2017, we officially met our goal to purchase enough renewable energy to match all the electricity consumed by our operations around the world. I want to close by saying thank you to our employees.", filler, filler, filler];
const blank = await api("/api/documents/blank", "POST", { notebookId: NB, title: "Q1 2018" });
const rt = await api(`/api/documents/${blank.id}/rich-text`);
await api(`/api/documents/${blank.id}/rich-text`, "PUT", { richText: { type: "doc", content: paras.map((text) => ({ type: "paragraph", attrs: { blockId: id() }, content: [{ type: "text", text }] })) }, rev: rt.rev });
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await page.goto(`${BASE}/n/${NB}?doc=${blank.id}`, { waitUntil: "networkidle", timeout: 120000 });
await page.waitForSelector("[data-reader-root] [data-block-id]");
const block = page.locator("[data-reader-root] [data-block-id]").nth(4);
const box = await block.boundingBox();
await page.mouse.move(box.x + 4, box.y + 10);
await page.mouse.down();
await page.mouse.move(box.x + 420, box.y + 10, { steps: 8 });
await page.mouse.up();
await page.waitForSelector('[data-selection-popover] [data-track="assistant"]');
await page.locator('[data-selection-popover] [data-track="assistant"]').first().click();
await page.waitForSelector("[data-assistant-bar] textarea");
await page.keyboard.type("Is this renewable claim true hour by hour?");
await page.screenshot({ path: `${OUT}/1-question-typed.png` });
await page.keyboard.press("Enter");
await page.waitForTimeout(1500);
console.log("sent shown:", await page.locator("[data-assistant-bar] [data-assistant-sent]").innerText().catch(() => null));
await page.screenshot({ path: `${OUT}/2-question-stays.png` });
await page.waitForSelector('[data-side-card="assistant"]', { timeout: 60000 });
await page.waitForTimeout(1500);
const m = () => page.evaluate(() => { const hb = Math.max(...[...document.querySelectorAll(".docs-header, .docs-unitos-row button")].map(e=>e.getBoundingClientRect().bottom)); console.log; window.__hb=hb; const c = document.querySelector('[data-side-card="assistant"]').getBoundingClientRect(); const b = document.querySelector('[data-side-card="assistant"] .overflow-y-auto'); return { top: c.top, h: c.height, w: c.width, scrollH: b.scrollHeight, clientH: b.clientHeight, win: innerHeight, cover: window.__hb }; });
console.log(await m());
await page.screenshot({ path: `${OUT}/3-answer.png` });
await page.locator('[data-side-card="assistant"] textarea').fill("And the renewable contracts, how long are they?");
await page.keyboard.press("Enter");
await page.waitForTimeout(1500);
await page.screenshot({ path: `${OUT}/4-follow-up-running.png` });
await page.waitForTimeout(7000);
console.log(await m());
await page.screenshot({ path: `${OUT}/5-follow-up-answer.png` });
await browser.close();
