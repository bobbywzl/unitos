// A click away from a region of an Original page and its card puts both away.
// NB=<project> DOC=<PDF import> node scripts/qa/ui-original-click-away.mjs <outDir>
// The mock model (MOCK_ANSWERS) answers "What does a hom set mean here" with
// {reply, actions: [], matches: []}. Run on a document with no region yet.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const out = process.argv[2];
const { NB: nb, DOC: doc } = process.env;
const base = process.env.QA_BASE ?? "http://localhost:3111";
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await b.newContext({ viewport: { width: Number(process.env.W) || 1728, height: 1000 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("pageerror", e.message));
await page.addInitScript(([d]) => {
  sessionStorage.setItem(`unitos-docs-original:${d}`, "1");
  localStorage.setItem("unitos-full-reading", "0");
  if (!localStorage.getItem("unitos-original-tool")) localStorage.setItem("unitos-original-tool", "box");
}, [doc]);
await page.goto(`${base}/n/${nb}?doc=${doc}`, { waitUntil: "networkidle" });
const layer = page.locator(".docs-original-layer").first();
await layer.waitFor({ timeout: 60000 });
await page.waitForTimeout(1500);
const card = page.locator("[data-original-card]");
const region = page.locator("[data-original-pending]");
let pass = 0;
let fail = 0;
const check = (name, ok) => {
  if (ok) pass++;
  else fail++;
  console.log(ok ? "ok  " : "FAIL", name);
};
const box = () => layer.boundingBox();
const drag = async (x1, y1, x2, y2) => {
  const o = await box();
  await page.mouse.move(o.x + x1, o.y + y1);
  await page.mouse.down();
  await page.mouse.move(o.x + (x1 + x2) / 2, o.y + (y1 + y2) / 2, { steps: 4 });
  await page.mouse.move(o.x + x2, o.y + y2, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(500);
};
const click = async (x, y) => {
  const o = await box();
  await page.mouse.click(o.x + x, o.y + y);
  await page.waitForTimeout(400);
};
const tool = async (name) => {
  await page.evaluate((n) => localStorage.setItem("unitos-original-tool", n), name);
  await page.reload({ waitUntil: "networkidle" });
  await layer.waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
};

// Box: a click on the page away from the region.
await drag(200, 120, 420, 200);
check("box opens the card", (await card.count()) === 1 && (await region.count()) === 1);
await page.screenshot({ path: `${out}/1-card.png` });
await click(300, 160);
check("a click on the region keeps the card", (await card.count()) === 1);
await card.locator("textarea").click();
check("a click in the card keeps the card", (await card.count()) === 1);
await click(120, 420);
check("a click on the page closes the card", (await card.count()) === 0);
check("the region is gone", (await region.count()) === 0);
await page.screenshot({ path: `${out}/2-closed.png` });

// A click outside the page.
await drag(200, 120, 420, 200);
const o = await box();
await page.mouse.click(o.x - 30, o.y + 300);
await page.waitForTimeout(400);
check("a click beside the page closes the card", (await card.count()) === 0 && (await region.count()) === 0);
await drag(200, 120, 420, 200);
await page.mouse.click(o.x + o.width / 2, Math.max(4, o.y - 40));
await page.waitForTimeout(400);
check("a click above the page closes the card", (await card.count()) === 0);

// A press that starts in the card and ends outside it is not a click away.
await drag(200, 120, 420, 200);
await card.locator("textarea").fill("some typed words to select");
const ta = await card.locator("textarea").boundingBox();
await page.mouse.move(ta.x + ta.width - 10, ta.y + 12);
await page.mouse.down();
await page.mouse.move(ta.x - 80, ta.y + 12, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(400);
check("a pull that starts in the card keeps the card", (await card.count()) === 1);

// Typed words stay with the region.
await click(120, 520);
check("a click away with words closes the card", (await card.count()) === 0);
const kept = page.locator(".docs-original-marks").first().locator("path");
check("the region with words stays on the page", (await kept.count()) >= 1);
await page.screenshot({ path: `${out}/3-words-kept.png` });
await click(300, 160);
check("a click on the region opens the card with the words", (await card.count()) === 1 && (await card.locator("textarea").inputValue()) === "some typed words to select");
await card.locator("textarea").fill("");
await click(120, 520);
check("with the words cleared the region goes", (await card.count()) === 0 && (await kept.count()) === 0);

// A conversation's card.
await drag(200, 300, 460, 380);
await card.locator("textarea").fill("What does a hom set mean here?");
await card.locator("[data-track=original-ask]").click();
await card.locator("[data-original-turn=assistant]").waitFor({ timeout: 60000 });
await page.waitForTimeout(900);
await page.screenshot({ path: `${out}/4-conversation.png` });
await click(300, 340);
check("a click on the conversation's region keeps the card", (await card.count()) === 1);
await click(120, 620);
check("a click away closes the conversation's card", (await card.count()) === 0);
await page.waitForTimeout(800);
console.log("stored marks", await page.locator(".docs-original-marks").first().locator("[data-source-id]").count());
check("the conversation's region stays", (await kept.count()) === 1);
await click(300, 340);
check("a click on its region opens the conversation again", (await card.locator("[data-original-turn=assistant]").count()) === 1);
// A new region with its card open, then a click on the conversation's region.
await click(120, 620);
await drag(200, 480, 420, 540);
await click(300, 340);
check("a click on another region opens that region's card", (await page.locator("[data-original-chat]").count()) === 1);
await click(120, 620);

// Highlighter: a click away is a click, a click on the haze adds to it.
await tool("highlighter");
const paint = async (x1, y1, x2, y2) => {
  const p = await box();
  await page.mouse.click(p.x + x1, p.y + y1);
  await page.mouse.move(p.x + (x1 + x2) / 2, p.y + (y1 + y2) / 2, { steps: 6 });
  await page.mouse.move(p.x + x2, p.y + y2, { steps: 6 });
  await page.mouse.click(p.x + x2, p.y + y2);
  await page.waitForTimeout(500);
};
await paint(200, 600, 420, 600);
check("the highlighter opens the card", (await card.count()) === 1);
const strokes = () => region.locator("path").count();
const one = await strokes();
await paint(260, 602, 440, 612);
check("a stroke from the haze adds to it", (await card.count()) === 1 && (await strokes()) === one + 1);
await page.screenshot({ path: `${out}/5-haze.png` });
await click(150, 200);
check("a click away closes the haze's card", (await card.count()) === 0 && (await region.count()) === 0);
check("the click away starts no stroke", (await page.locator(".docs-original-layer[data-painting]").count()) === 0);
await page.mouse.move((await box()).x + 300, (await box()).y + 260, { steps: 5 });
await page.waitForTimeout(300);
check("nothing paints after the click away", (await region.count()) === 0);
await page.screenshot({ path: `${out}/6-haze-closed.png` });

console.log(`${pass} passed, ${fail} failed`);
await b.close();
process.exit(fail ? 1 : 0);
