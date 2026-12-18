// The highlighter's steps beside the pointer on an Original page.
// node scripts/qa/ui-highlighter-steps.mjs <outDir>; set the document and project ids below.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const out = process.argv[2];
const doc = "cmxslnaoq000h7d0wdok28shy", nb = "cmxsljwxo000m7dyeb51sox70";
const b = await chromium.launch();
for (const dark of [false]) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: dark ? "dark" : "light" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("pageerror", e.message));
  await page.addInitScript(([d]) => { sessionStorage.setItem(`unitos-docs-original:${d}`, "1"); localStorage.setItem("unitos-original-tool", "highlighter"); }, [doc]);
  await page.goto(`http://localhost:3111/n/${nb}?doc=${doc}`, { waitUntil: "networkidle" });
  const layer = page.locator(".docs-original-layer").first();
  await layer.waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  const box = await layer.boundingBox();
  const sfx = dark ? "-dark" : "";
  const tip = () => page.locator(".docs-original-step").evaluateAll((els) => els.map((e) => [e.textContent, e.dataset.step, Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().top)]));
  console.log("bar hint", await page.locator(".docs-original-hint").count(), "tips before hover", await tip());
  const x0 = box.x + 150, y0 = box.y + 160;
  await page.mouse.move(x0, y0);
  await page.waitForTimeout(200);
  console.log("hover", x0, y0, await tip());
  await page.screenshot({ path: `${out}/1-click-to-start${sfx}.png` });
  await page.mouse.click(x0, y0);
  await page.waitForTimeout(200);
  console.log("after click", await tip());
  await page.screenshot({ path: `${out}/2-move${sfx}.png` });
  await page.mouse.move(x0 + 260, y0 + 4, { steps: 20 });
  await page.waitForTimeout(200);
  console.log("after move", await tip());
  await page.screenshot({ path: `${out}/3-click-to-stop${sfx}.png` });
  await page.mouse.click(x0 + 260, y0 + 4);
  await page.waitForTimeout(500);
  console.log("after stop", await tip(), "card", await page.locator("[data-original-card]").count());
  await page.screenshot({ path: `${out}/4-card${sfx}.png` });
  // over the card: no tip; right edge flips; lasso: no tip
  await page.locator("[data-original-card] textarea").hover();
  console.log("over card", await tip());
  await page.locator("[data-original-card] [data-track=original-close]").click();
  await page.mouse.move(box.x + box.width - 5, y0 + 200);
  await page.waitForTimeout(200);
  console.log("page right edge", await tip());
  await page.locator('[data-track="docs:original-tool:lasso"]').click();
  await page.mouse.move(x0, y0 + 50);
  await page.waitForTimeout(200);
  console.log("lasso", await tip());
  await ctx.close();
}
await b.close();
