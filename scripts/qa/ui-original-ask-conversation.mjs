// Ask on a region of an Original page is a conversation in the card.
// NB=<project> DOC=<PDF import> node scripts/qa/ui-original-ask-conversation.mjs <outDir>
// The mock model (MOCK_ANSWERS) answers "What does a hom set mean here", then
// "Why must the category be locally small", with {reply, actions: [], matches: []}
// (the first match wins, and a follow-up's prompt holds the first question).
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
const open = async () => {
  await page.goto(`http://localhost:3111/n/${nb}?doc=${doc}`, { waitUntil: "networkidle" });
  const layer = page.locator(".docs-original-layer").first();
  await layer.waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  return layer.boundingBox();
};
const card = page.locator("[data-original-card]");
const turns = () => card.locator("[data-original-turn]").evaluateAll((els) => els.map((e) => `${e.dataset.originalTurn}: ${e.textContent.slice(0, 50)}`));
const loop = async (box, cx, cy, rx, ry) => {
  await page.mouse.move(box.x + cx + rx, box.y + cy);
  await page.mouse.down();
  for (let i = 1; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    await page.mouse.move(box.x + cx + Math.cos(a) * rx, box.y + cy + Math.sin(a) * ry);
  }
  await page.mouse.up();
};

let box = await open();
await loop(box, box.width / 2, 200, box.width * 0.38, 45);
await card.waitFor();
await card.locator("textarea").fill(Q1);
await page.screenshot({ path: `${out}/1-question.png` });
await card.locator("[data-track=original-ask]").click();
await page.waitForTimeout(700);
console.log("while it runs", await turns(), "chat", await page.locator("[data-original-chat]").count());
await page.screenshot({ path: `${out}/2-asked.png` });
await card.locator("[data-original-turn=assistant]").waitFor({ timeout: 60000 });
await page.waitForTimeout(600);
console.log("answered", await turns());
await page.screenshot({ path: `${out}/3-answer.png` });

await card.locator("[data-original-follow-up]").fill(Q2);
await card.locator("[data-track=original-send]").click();
await page.waitForTimeout(700);
await page.screenshot({ path: `${out}/4-follow-up-asked.png` });
await card.locator("[data-original-turn=assistant]").nth(1).waitFor({ timeout: 60000 });
await page.waitForTimeout(600);
console.log("follow-up answered", await turns());
// The card stands beside the page, and nothing scrolls sideways.
const pageBox = await page.locator(".docs-original-layer").first().boundingBox();
const cardBox = await card.boundingBox();
console.log("dock", await card.getAttribute("data-original-dock"), "card right of the page", cardBox.x >= pageBox.x + pageBox.width, "sideways scroll", await page.evaluate(() => [...document.querySelectorAll("*")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible" && getComputedStyle(e).overflowX !== "hidden" && e.contains(document.querySelector(".docs-original"))).length), "inside the window", cardBox.x + cardBox.width <= page.viewportSize().width, "regenerate", await card.locator("[data-track=original-answer-regenerate]").count());
await page.screenshot({ path: `${out}/5-follow-up-answer.png` });
// Expand: the full conversation view, and back.
await card.locator("[data-track=original-chat-expand]").click();
await page.locator("[data-conversation-view]").waitFor();
await page.waitForTimeout(500);
console.log("full view turns", await page.locator("[data-conversation-view] [data-original-turn]").count());
await page.screenshot({ path: `${out}/5b-full-view.png` });
await page.locator("[data-track=conversation-view-close]").click();
await page.waitForTimeout(300);

// Closed, then a press on the region: the whole conversation is back.
await card.locator("[data-track=original-close]").click();
await page.waitForTimeout(800);
console.log("closed", await card.count());
// The page scrolled to keep the card's foot in view.
box = await page.locator(".docs-original-layer").first().boundingBox();
await page.mouse.click(box.x + box.width / 2, box.y + 200);
await card.waitFor();
await page.waitForTimeout(600);
console.log("opened from the region", await turns());
await page.screenshot({ path: `${out}/6-opened-from-region.png` });

// After a reload too, and in dark mode.
await page.emulateMedia({ colorScheme: "dark" });
await page.addInitScript(() => localStorage.setItem("theme", "dark"));
box = await open();
await page.mouse.click(box.x + box.width / 2, box.y + 200);
await card.waitFor();
await page.waitForTimeout(600);
console.log("after a reload", await turns(), "tray tab", await page.locator('[data-annotation-source-id]').count());
await page.screenshot({ path: `${out}/7-after-reload.png` });
await card.locator("[data-track=original-close]").click();

// Explain on another region still works, and its card takes a next message.
await loop(box, box.width / 2, 420, box.width * 0.38, 40);
await card.waitFor();
await card.locator("[data-track=original-explain]").click();
await card.locator("[data-original-turn=assistant]").waitFor({ timeout: 60000 });
await page.waitForTimeout(1500);
console.log("explain", await turns(), "box", await card.locator("[data-original-follow-up]").count());
await page.screenshot({ path: `${out}/8-explain.png` });
await card.locator("[data-original-follow-up]").fill(Q2);
await card.locator("[data-track=original-send]").click();
await card.locator("[data-original-turn=assistant]").nth(1).waitFor({ timeout: 60000 }).catch(() => {});
await page.waitForTimeout(600);
console.log("explain continued", await turns(), await card.locator("p.text-red-600").allTextContents());
await page.screenshot({ path: `${out}/9-explain-continued.png` });
await b.close();
