// On an Original page a request that is loading does not hold the other regions.
// NB=<project> DOC=<PDF import> node scripts/qa/ui-original-background-runs.mjs <outDir>
// Mock model as in ui-original-ask-conversation.mjs, with MOCK_KIMI_DELAY_MS=6000.
// Run on a document with no region yet.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const out = process.argv[2];
const { NB: nb, DOC: doc } = process.env;
const Q1 = "Why must the category be locally small?";
const Q2 = "What does a hom set mean here?";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: Number(process.env.W) || 1728, height: 1000 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("pageerror", e.message));
await page.addInitScript(([d]) => {
  sessionStorage.setItem(`unitos-docs-original:${d}`, "1");
  localStorage.setItem("unitos-original-tool", "lasso");
}, [doc]);
await page.goto(`http://localhost:3111/n/${nb}?doc=${doc}`, { waitUntil: "networkidle" });
const layer = page.locator(".docs-original-layer").first();
await layer.waitFor({ timeout: 60000 });
await page.waitForTimeout(1500);
const card = page.locator("[data-original-card]");
const turns = () => card.locator("[data-original-turn]").evaluateAll((els) => els.map((e) => `${e.dataset.originalTurn}: ${e.textContent.slice(0, 44)}`));
const box = () => layer.boundingBox();
const loop = async (cy) => {
  const r = await box();
  const cx = r.width / 2, rx = r.width * 0.38, ry = 40;
  await page.mouse.move(r.x + cx + rx, r.y + cy);
  await page.mouse.down();
  for (let i = 1; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    await page.mouse.move(r.x + cx + Math.cos(a) * rx, r.y + cy + Math.sin(a) * ry);
  }
  await page.mouse.up();
};
const press = async (cy) => {
  const r = await box();
  await page.mouse.click(r.x + r.width / 2, r.y + cy);
  await page.waitForTimeout(500);
};

// A: ask, and while its answer is on its way draw B and ask there.
await loop(200);
await card.locator("textarea").fill(Q1);
await card.locator("[data-track=original-ask]").click();
await page.waitForTimeout(600);
await loop(460);
await page.waitForTimeout(400);
console.log("B's question card while A runs", await card.locator("[data-track=original-ask]").count(), "A's region pulses", await page.locator("[data-original-run]").count());
await page.screenshot({ path: `${out}/1-new-region-while-loading.png` });
await card.locator("textarea").fill(Q2);
await card.locator("[data-track=original-ask]").click();
await page.waitForTimeout(600);
// Back to A while both run.
await press(200);
console.log("A opened while both run", await turns(), "thinking", await card.getByText("Thinking").count());
await page.screenshot({ path: `${out}/2-first-region-opened-while-loading.png` });
await card.locator("[data-original-turn=assistant]").waitFor({ timeout: 60000 });
console.log("A answered", await turns());
await page.waitForTimeout(7000);
await press(460);
console.log("B, answered while A's card showed", await turns());
await page.screenshot({ path: `${out}/3-second-region-answered.png` });

// A follow-up on B; while it runs, A (a stored region) opens.
await card.locator("[data-original-follow-up]").fill(Q1);
await card.locator("[data-track=original-send]").click();
await page.waitForTimeout(600);
await press(200);
console.log("A opened while B's follow-up runs", (await turns()).length);
// Closed while it runs: the answer still lands.
await card.locator("[data-track=original-close]").click();
await page.waitForTimeout(9000);
await press(460);
console.log("B after its follow-up, card closed meanwhile", await turns());
await b.close();
