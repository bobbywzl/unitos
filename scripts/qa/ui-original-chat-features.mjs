// The conversation card of an Original page has the assistant card's functions:
// Queue while an answer runs, Ask about this, a side chat, a comment, and the head moves the card.
// NB=<project> DOC=<PDF import> node scripts/qa/ui-original-chat-features.mjs <outDir>
// Mock model as in ui-original-ask-conversation.mjs, with MOCK_KIMI_DELAY_MS=5000 and
// answers for "Give one example" and "Say it shorter" first in MOCK_ANSWERS.
// Run on a document with no region yet.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const out = process.argv[2];
const { NB: nb, DOC: doc } = process.env;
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
  await page.locator(".docs-original-layer").first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
};
await open();
const layer = page.locator(".docs-original-layer").first();
const card = page.locator("[data-original-chat]");
const turns = () => card.locator("[data-original-turn]").evaluateAll((els) => els.map((e) => `${e.dataset.originalTurn}: ${e.textContent.slice(0, 50)}`));
const follow = card.locator("[data-original-follow-up]");
const answers = (n) => page.waitForFunction((k) => document.querySelectorAll("[data-original-chat] [data-original-turn=assistant]").length >= k, n, { timeout: 60000 });
// Drag over the words of the last answer, then press a button of the answer's toolbar.
const pick = async (track) => {
  const last = card.locator("[data-original-turn=assistant]").last();
  await last.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const r = await last.boundingBox();
  await page.mouse.move(r.x + 20, r.y + 14);
  await page.mouse.down();
  await page.mouse.move(r.x + 150, r.y + 14, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  await page.locator(`[data-track="${track}"]`).click();
  await page.waitForTimeout(400);
};

const r = await layer.boundingBox();
const cx = r.width / 2, rx = r.width * 0.38, ry = 40, cy = 200;
await page.mouse.move(r.x + cx + rx, r.y + cy);
await page.mouse.down();
for (let i = 1; i <= 24; i++) {
  const a = (i / 24) * Math.PI * 2;
  await page.mouse.move(r.x + cx + Math.cos(a) * rx, r.y + cy + Math.sin(a) * ry);
}
await page.mouse.up();
await page.locator("[data-original-card] textarea").fill("Why must the category be locally small?");
await page.locator("[data-track=original-ask]").click();
await page.waitForTimeout(800);

// Queue: a message typed while the answer runs waits, then goes out.
await follow.fill("Say it shorter");
const queueButton = card.locator("[data-track=assistant-queue]");
console.log("button while typing during a run:", (await queueButton.textContent())?.trim());
await page.screenshot({ path: `${out}/q1-queue-button.png` });
await queueButton.click();
await page.waitForTimeout(400);
console.log("queued rows", await card.locator("[data-track=assistant-queue-remove]").count(), "box empty", (await follow.inputValue()) === "");
await page.screenshot({ path: `${out}/q2-queued.png` });
await answers(2);
console.log("after the queue ran", await turns());

// Move: the head drags the card.
const head = card.locator("[data-original-chat-head]");
const before = await card.boundingBox();
const h = await head.boundingBox();
await page.mouse.move(h.x + 80, h.y + h.height / 2);
await page.mouse.down();
await page.mouse.move(h.x + 20, h.y + h.height / 2 + 60, { steps: 5 });
await page.mouse.up();
const after = await card.boundingBox();
console.log("card moved by", Math.round(after.x - before.x), Math.round(after.y - before.y));

// Ask about this: the quote rides on the next message.
await pick("assistant-quote-ask");
console.log("quote chip", await card.locator("[data-track=assistant-quote-remove]").count());
await page.screenshot({ path: `${out}/q3-quote.png` });
await follow.fill("What does a hom set mean here?");
await card.locator("[data-track=original-send]").click();
await answers(3);
console.log("after the quoted message", (await turns()).slice(-2));

// Comment on an answer.
await pick("assistant-answer-comment");
await card.locator("textarea").last().fill("Check this against the textbook.");
await page.screenshot({ path: `${out}/q4-comment.png` });
await card.locator("[data-track=assistant-comment-send]").click();
await page.waitForTimeout(1500);
console.log("comments line", (await card.locator("[data-track=assistant-comments-open]").textContent().catch(() => null))?.trim());

// Side chat off a quote of an answer.
await pick("assistant-side-chat-start");
console.log("side chat header", await card.locator("[data-track=assistant-side-chat-back]").count(), "turns", (await turns()).length);
await follow.fill("Give one example");
await card.locator("[data-track=original-send]").click();
await answers(1);
console.log("side chat", await turns());
await page.screenshot({ path: `${out}/q5-side-chat.png` });
await card.locator("[data-track=assistant-side-chat-back]").click();
await page.waitForTimeout(400);
console.log("back in the conversation", (await turns()).length, "chips", await card.locator("[data-track^=assistant-side-chats]").count());
await page.screenshot({ path: `${out}/q6-back-with-chip.png` });

// After a reload the region opens the conversation with its side chat and comment.
await open();
const r2 = await layer.boundingBox();
await page.mouse.click(r2.x + r2.width / 2, r2.y + cy);
await page.waitForTimeout(2500);
console.log("after reload", (await turns()).length, "chips", await card.locator("[data-track^=assistant-side-chats]").count(), "comments", (await card.locator("[data-track=assistant-comments-open]").textContent().catch(() => null))?.trim());
await page.screenshot({ path: `${out}/q7-after-reload.png` });
await b.close();
