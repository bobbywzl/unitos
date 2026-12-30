// Drives the running app against the mock model (scripts/qa/mock-kimi.mjs):
// regions on an image in the page editor (SPEC.md §30). A blank document
// with a pasted image: a click on the image offers Highlighter; click, move,
// click paints a haze and opens Highlight & ask; Comment, a color, Explain,
// Ask, and Add to notes each store the region; the Annotations tab and the
// note show the highlighted part as a picture. Prints PASS/FAIL.
// MOCK_ANSWERS, in this order: [{match: "Explain the highlighted spot", text: "The highlighted part is step one..."},
//                {match: "What is step three", text: '{"reply": "Step three is the early position...", "actions": [], "matches": []}'}]
//   node scripts/qa/ui-image-regions.mjs <outDir>
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const base = process.env.BASE ?? "http://localhost:3111";
const SHOT = process.argv[2] ?? ".";
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
const api = async (path, method, body) => {
  const res = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
};

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const page = await browser.newPage({ viewport: { width: Number(process.env.W) || 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
try {
  await run();
} catch (e) {
  results.push(`CRASH ${String(e).split("\n")[0]}`);
  await page.screenshot({ path: `${SHOT}/crash.png` }).catch(() => {});
}
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL") || r.startsWith("CRASH")) ? 1 : 0);

async function run() {
  // A picture with four parts, as a slide would be.
  const shot = await browser.newPage({ viewport: { width: 720, height: 200 } });
  await shot.setContent(
    `<div style="font:13px Georgia;padding:18px;background:#f4ead9;height:200px;box-sizing:border-box"><div style="font:10px Arial;letter-spacing:2px;margin-bottom:14px">HOW A DEAL COMES TOGETHER</div><div style="display:flex;gap:18px">${[
      "A company surfaces through our own network.",
      "We go to the founder directly.",
      "We take an early position with a first check.",
      "When the company breaks out, our LPs come in.",
    ]
      .map((text, i) => `<div style="flex:1"><div style="font-size:20px;margin-bottom:8px">${i + 1}</div>${text}</div>`)
      .join("")}</div></div>`,
  );
  const png = (await shot.screenshot()).toString("base64");
  await shot.close();

  const nb = await api("/api/notebooks", "POST", { title: `QA image regions ${Date.now()}` });
  const doc = await api("/api/documents/blank", "POST", { notebookId: nb.id, title: "Image regions (QA)" });
  await page.goto(`${base}/n/${nb.id}?doc=${doc.id}`, { waitUntil: "networkidle" });
  const editor = "[data-docs-editor] .ProseMirror";
  await page.waitForSelector(editor, { timeout: 60000 });
  await page.locator(editor).click();
  await page.keyboard.type("About the fund");
  await page.keyboard.press("Enter");
  await page.locator(editor).evaluate((el, b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "shot.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, png);
  const img = page.locator(`${editor} figure.docs-img img`).first();
  await img.waitFor({ timeout: 15000 });
  await page.waitForFunction((sel) => /\/api\/images\//.test(document.querySelector(sel)?.getAttribute("src") ?? ""), `${editor} figure.docs-img img`, { timeout: 15000 });
  await page.waitForTimeout(800);

  const tools = page.locator('[data-selection-popover][data-track-surface="ai-toolbar"]');
  const row = tools.locator('button[data-track="image-highlighter"]');
  const layer = page.locator(".docs-img-regions .docs-original-layer").first();
  const card = page.locator(".docs-img-cards [data-original-card]");
  const box = () => page.locator(`${editor} figure.docs-img .docs-img-box`).first().boundingBox();
  // Click, move, click: a haze over part `n` of the four (0 to 3).
  const paint = async (n) => {
    const b = await box();
    const x = b.x + b.width * (0.04 + n * 0.245);
    const y = b.y + b.height * 0.55;
    await page.mouse.click(x, y);
    for (let i = 1; i <= 12; i++) await page.mouse.move(x + (b.width * 0.17 * i) / 12, y + (i % 2) * 3);
    await page.mouse.click(x + b.width * 0.17, y);
  };
  const arm = async (at = 0.5) => {
    const b = await box();
    await page.mouse.click(b.x + b.width * at, b.y + b.height * 0.08);
    await row.waitFor({ timeout: 5000 });
    await row.click();
    await page.waitForFunction(() => document.querySelector(".docs-img-regions .docs-original-layer")?.getAttribute("data-original-tool") === "highlighter", null, { timeout: 5000 });
  };
  // A card pops in: a click on a part that still moves makes Playwright
  // scroll the pane to find it.
  const settle = () => page.waitForTimeout(450);
  const top = async () => Math.round((await box()).y);
  const marks = () => page.locator(".docs-img-regions .docs-original-marks [data-source-id]").count();

  const top0 = await top();
  // 1. A click on the image: the tools offer Highlighter.
  {
    const b = await box();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height * 0.08);
  }
  await row.waitFor({ timeout: 5000 });
  check("a click on the image offers Highlighter", await row.isVisible());
  await settle();
  await page.screenshot({ path: `${SHOT}/1-image-tools.png` });
  await row.click();
  await tools.waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
  check("Highlighter puts the tools away", (await tools.count()) === 0);
  check("the highlighter is on over the image", (await layer.getAttribute("data-original-tool")) === "highlighter");

  // 2. Click, move, click: the haze and Highlight & ask.
  await paint(0);
  await card.waitFor({ timeout: 5000 });
  await settle();
  check("click, move, click opens Highlight & ask", await card.isVisible());
  await page.screenshot({ path: `${SHOT}/2-highlight-and-ask.png` });

  // 3. Comment.
  check("the card's box has the focus", await page.evaluate(() => document.activeElement?.tagName === "TEXTAREA"));
  await page.keyboard.type("Deal flow starts here");
  check("typing in the card adds nothing to the text", (await page.locator(editor).innerText()).includes("Deal flow") === false);
  await card.locator('button[data-track="original-comment"]').click();
  await card.waitFor({ state: "detached", timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll(".docs-img-regions .docs-original-marks [data-source-id]").length === 1, null, { timeout: 10000 });
  check("Comment keeps the region on the image", (await marks()) === 1);
  check("the highlighter goes off after a save", (await layer.getAttribute("data-original-tool")) === null);

  // 4. A color keeps a highlight.
  await arm();
  await paint(1);
  await card.waitFor({ timeout: 5000 });
  await settle();
  await card.locator('button[data-track="original-highlight:sage"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".docs-img-regions .docs-original-marks [data-source-id]").length === 2, null, { timeout: 10000 });
  check("a color keeps the region as a highlight", (await marks()) === 2);

  // 5. Ask: a conversation in the card.
  await arm();
  await paint(2);
  await card.waitFor({ timeout: 5000 });
  await settle();
  await card.locator("textarea").fill("What is step three?");
  await card.locator('button[data-track="original-ask"]').click();
  const answer = page.locator(".docs-img-cards [data-original-chat]").getByText("Step three is the early position", { exact: false }).first();
  await answer.waitFor({ timeout: 30000 });
  check("Ask answers in the card", await answer.isVisible());
  await page.waitForTimeout(600);
  check("the page keeps its place", (await top()) === top0, `${top0} -> ${await top()}`);
  await page.screenshot({ path: `${SHOT}/3-ask-conversation.png` });
  await page.locator('.docs-img-cards [data-original-chat] button[data-track="original-close"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".docs-img-regions .docs-original-marks [data-source-id]").length === 3, null, { timeout: 10000 });
  check("the conversation's region stays on the image", (await marks()) === 3);

  // 6. A press on the conversation's region opens it again; a press beside
  // every region opens the image's tools.
  {
    const b = await box();
    await page.mouse.click(b.x + b.width * (0.04 + 2 * 0.245 + 0.08), b.y + b.height * 0.55);
  }
  await page.locator(".docs-img-cards [data-original-chat]").waitFor({ timeout: 5000 });
  await settle();
  check("a press on the region opens its conversation", (await page.locator(".docs-img-cards [data-original-turn]").count()) >= 2);
  check("a press on a region keeps the image's tools away", (await tools.count()) === 0);
  await page.locator('.docs-img-cards [data-original-chat] button[data-track="original-close"]').click();

  // 7. Explain.
  await arm();
  await paint(3);
  await card.waitFor({ timeout: 5000 });
  await settle();
  await card.locator('button[data-track="original-explain"]').click();
  const explained = page.locator(".docs-img-cards [data-original-chat]").getByText("The highlighted part is step one", { exact: false }).first();
  await explained.waitFor({ timeout: 30000 });
  await settle();
  check("Explain answers in the card", await explained.isVisible());
  await page.locator('.docs-img-cards [data-original-chat] button[data-track="original-close"]').click();

  // 8. Add to notes.
  await arm(0.95);
  {
    const b = await box();
    const y = b.y + b.height * 0.25;
    await page.mouse.click(b.x + b.width * 0.3, y);
    for (let i = 1; i <= 10; i++) await page.mouse.move(b.x + b.width * (0.3 + 0.03 * i), y);
    await page.mouse.click(b.x + b.width * 0.6, y);
  }
  await card.waitFor({ timeout: 5000 });
  await settle();
  await card.locator("textarea").fill("The four steps of a deal");
  const add = card.locator('button[data-track="original-add-to-notes"]');
  check("the card offers Add to notes", (await add.count()) === 1);
  if (await add.count()) {
    await add.click();
    await card.waitFor({ state: "detached", timeout: 10000 });
  }
  await page.waitForTimeout(1500);
  // The note opens in the tray; its row unfolds on a press.
  const noteRow = page.locator("[data-note-id]", { hasText: "The four steps of a deal" }).first();
  if ((await page.locator("[data-note-id] [data-region-spot] img").count()) === 0) await noteRow.click();
  const noteSpot = page.locator("[data-note-id] [data-region-spot] img").first();
  await noteSpot.waitFor({ timeout: 10000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelector("[data-note-id] [data-region-spot] img")?.complete, null, { timeout: 15000 }).catch(() => {});
  check("the note shows the highlighted part", (await noteSpot.count()) === 1 && (await noteSpot.evaluate((el) => el.complete && el.naturalWidth > 0)));
  await page.screenshot({ path: `${SHOT}/4-note-with-spot.png` });

  // 9. The Annotations tab shows the highlighted part in the card.
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".docs-img-regions .docs-original-marks [data-source-id]", { timeout: 30000 });
  check("every region is back after a reload", (await marks()) === 5, String(await marks()));
  await page.screenshot({ path: `${SHOT}/5-regions-on-image.png` });
  // The Annotations tab: every card of a region shows its part.
  await page.locator('[data-tip="Annotations"], [aria-label="Annotations"]').first().click().catch(() => {});
  const tabSpots = page.locator("[data-region-spot] img");
  await tabSpots.first().waitFor({ timeout: 8000 }).catch(() => {});
  check("the Annotations tab shows the highlighted parts", (await tabSpots.count()) >= 1, String(await tabSpots.count()));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${SHOT}/6-annotations-tab.png` });
  // A collapsed card shows the part too; its quote symbol jumps to the region.
  const jump = page.locator('[data-annotation-kind="comment"] [data-track="annotation-quote"]').first();
  if (await jump.count()) {
    await jump.click();
    await page.waitForFunction(() => document.querySelector(".docs-img-regions .docs-original-flash") !== null, null, { timeout: 5000 }).catch(() => {});
    check("the quote symbol jumps to the region", (await page.locator(".docs-img-regions .docs-original-flash").count()) === 1);
  } else check("the quote symbol jumps to the region", false, "no quote symbol");

  // 10. Viewing: the highlighter works on a document that is read, not written.
  await page.evaluate((id) => localStorage.setItem(`unitos-docs-mode:${id}`, "viewing"), doc.id);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".docs-img-regions .docs-original-marks [data-source-id]", { timeout: 30000 });
  check("Viewing: the text takes no typing", (await page.locator(editor).getAttribute("contenteditable")) === "false");
  await arm();
  {
    const b = await box();
    const y = b.y + b.height * 0.88;
    await page.mouse.click(b.x + b.width * 0.1, y);
    for (let i = 1; i <= 10; i++) await page.mouse.move(b.x + b.width * (0.1 + 0.03 * i), y);
    await page.mouse.click(b.x + b.width * 0.4, y);
  }
  await card.waitFor({ timeout: 5000 });
  await settle();
  await page.keyboard.type("Read in Viewing");
  await page.screenshot({ path: `${SHOT}/7-viewing.png` });
  await card.locator('button[data-track="original-comment"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".docs-img-regions .docs-original-marks [data-source-id]").length === 6, null, { timeout: 10000 }).catch(() => {});
  check("Viewing: Comment keeps the region", (await marks()) === 6, String(await marks()));
  const text = await page.locator(editor).innerText();
  check("the text is as it was written", text.includes("About the fund") && !text.includes("Read in Viewing") && !text.includes("Deal flow"));

  const spots = await api(`/api/documents/${doc.id}/image-marks?notebookId=${nb.id}`, "GET");
  check("the regions read: comment, highlight, assistant, explain, note", ["comment", "highlight", "assistant", "explain", "note"].every((k) => spots.marks.some((m) => m.kind === k)), spots.marks.map((m) => m.kind).join(","));
  const res = await fetch(`${base}/api/documents/${doc.id}/spot/${spots.marks[0].sourceId}`);
  check("the spot route serves a picture", res.ok && res.headers.get("content-type") === "image/png");
  console.log(`NB=${nb.id} DOC=${doc.id}`);
}
