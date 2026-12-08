// No AI tool view jumps (SPEC.md §6, §7, §21), in a real browser against the
// mock model (scripts/qa/mock-kimi.mjs, a scripted {"reply","actions":[]}):
// the full conversation view holds while the pane scrolls under it and comes
// back after a full page load, in the block reader and the page editor; the
// Extract page, the graph, and the Stitch box come back after a full page
// load too; a message in the assistant panel moves nothing. A full page
// load stands for the refresh a new deploy turns into one. The mock's
// answer must hold the words "mock answer".
//
//   NB=<project> DOC=<long article> BLANK=<long blank document> \
//     node scripts/qa/ui-no-jumps.mjs [outDir]
//
// DOC and BLANK are long enough to scroll (60 paragraphs). The app runs on
// :3111 with sign-in off. Use fresh documents: old marks change what opens.
import { chromium } from "playwright-core";

const { NB, DOC, BLANK } = process.env;
const OUT = process.argv[2] ?? "scripts/qa/out";
const BASE = process.env.QA_BASE ?? "http://localhost:3111";
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium", headless: true });

const state = (page) =>
  page.evaluate(() => {
    const view = document.querySelector("[data-conversation-view]");
    const pane = document.querySelector("[data-reader-root]");
    const rect = view?.getBoundingClientRect();
    const paneRect = pane?.getBoundingClientRect();
    return {
      view: !!view,
      // The view covers the pane: its top edge is the pane's.
      covers: !!rect && !!paneRect && Math.abs(rect.top - paneRect.top) < 2,
      card: !!document.querySelector('[data-side-card="assistant"]'),
      top: pane?.scrollTop ?? -1,
      turns: view?.querySelectorAll("[data-answer]").length ?? 0,
      text: view?.innerText ?? "",
      inBox: document.activeElement?.matches("[data-conversation-view] textarea") === true,
    };
  });
// DEBUG=1 prints the pane's scroll and what the tab keeps at each step.
const dbg = async (page, label) => {
  if (!process.env.DEBUG) return;
  console.log(label, await page.evaluate(() => JSON.stringify({ top: document.querySelector("[data-reader-root]").scrollTop, kept: Object.entries(sessionStorage).filter(([k]) => /position|open/i.test(k)) })));
};
/** The view shows n answers: the last turn landed. */
const answers = (page, n) =>
  page.waitForFunction(
    (n) => (document.querySelector("[data-conversation-view]")?.innerText.split("mock answer").length ?? 0) - 1 >= n,
    n,
    { timeout: 90_000 },
  );
const press = async (page, locator) => {
  const box = await locator.first().boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};
const open = async (page, doc) => {
  await page.goto(`${BASE}/n/${NB}?doc=${doc}`, { waitUntil: "load", timeout: 180_000 });
  await page.waitForSelector("[data-reader-root] [data-block-id]", { timeout: 60_000 });
  await page.waitForTimeout(2500);
};

/** Ask on words in view, expand the card, and send in the view. */
async function conversationView(name, doc, shot) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page, doc);
  // Words in view that no annotation marks yet (a press on a mark opens its
  // card): scroll down, then back up, until the pane shows some.
  await page.mouse.move(500, 500);
  let at = null;
  for (const by of [600, -300, -300, -300, 900, 900]) {
    await page.mouse.wheel(0, by);
    await page.waitForTimeout(800);
    at = await page.evaluate(() => {
      const p = [...document.querySelectorAll("[data-reader-root] [data-block-id]")].find((el) => {
        const r = el.getBoundingClientRect();
        return r.top > 250 && r.top < 620 && (el.textContent ?? "").length > 40 && !el.querySelector("mark, [data-source-id], [data-annotation-id]");
      });
      const r = p?.getBoundingClientRect();
      return r ? { x: r.x, y: r.y } : null;
    });
    if (at) break;
  }
  if (!at) throw new Error(`${name}: no unmarked words in view`);
  await page.mouse.move(at.x + 20, at.y + 12);
  await page.mouse.down();
  await page.mouse.move(at.x + 320, at.y + 12, { steps: 8 });
  await page.mouse.up();
  await page.waitForSelector('[data-selection-popover] [data-track="assistant"]');
  await page.waitForTimeout(600);
  const before = (await state(page)).top;
  await press(page, page.locator('[data-selection-popover] [data-track="assistant"]'));
  await page.waitForTimeout(800);
  check(`${name}: opening the assistant's box scrolls nothing`, (await state(page)).top === before, `${before} then ${(await state(page)).top}`);
  await press(page, page.locator("[data-selection-popover] textarea"));
  await page.keyboard.type("What does this mean?");
  await page.keyboard.press("Enter");
  await page.waitForSelector('[data-side-card="assistant"]', { timeout: 90_000 });
  await page.waitForTimeout(1500);
  check(`${name}: the answer's card opens with no scroll`, (await state(page)).top === before, `${before} then ${(await state(page)).top}`);

  await dbg(page, "card");
  await press(page, page.locator('[data-track="assistant-expand"]'));
  await page.waitForSelector("[data-conversation-view]");
  await press(page, page.locator("[data-conversation-view] textarea"));
  await page.keyboard.type("Tell me more");
  await page.keyboard.press("Enter");
  let held = true;
  for (let i = 0; i < 16; i++) {
    await page.waitForTimeout(500);
    const s = await state(page);
    if (!s.view || !s.covers || !s.inBox) held = false;
  }
  let s = await state(page);
  check(`${name}: a message sent in the view keeps the view, and the box keeps the focus`, held && s.text.includes("Tell me more"));
  await answers(page, 2);
  await page.waitForTimeout(1500);
  s = await state(page);
  check(`${name}: the answer lands in the view`, s.view && s.covers && s.inBox);
  await page.screenshot({ path: `${OUT}/${shot}-1-sent-in-view.png` });

  // Whatever scrolls the pane under the view, the view still covers it.
  await page.evaluate(() => {
    const pane = document.querySelector("[data-reader-root]");
    pane.scrollBy({ top: 700 });
    [...pane.querySelectorAll("[data-block-id]")].at(-1)?.scrollIntoView();
  });
  await page.waitForTimeout(500);
  s = await state(page);
  check(`${name}: a scroll of the pane under the view leaves the view in place`, s.view && s.covers && s.top === 0, `top ${s.top}`);

  // A full page load: the view is back, with its turns and the focus.
  await dbg(page, "before load");
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(5000);
  await dbg(page, "after load");
  s = await state(page);
  check(`${name}: a full page load brings the view back`, s.view && s.covers && s.text.includes("Tell me more"));
  check(`${name}: the view's box has the focus after the load`, s.inBox);
  await page.screenshot({ path: `${OUT}/${shot}-2-after-load.png` });
  await page.keyboard.type("One more");
  await page.keyboard.press("Enter");
  await answers(page, 3);
  await page.waitForTimeout(1000);
  s = await state(page);
  check(`${name}: a message sent after the load lands in the view`, s.view && s.covers && s.text.includes("One more"));

  // Closed, the reader is back at the words, the card beside them.
  await dbg(page, "before close");
  await press(page, page.locator('[data-track="conversation-view-close"]'));
  await page.waitForTimeout(1500);
  await dbg(page, "closed");
  s = await state(page);
  check(`${name}: closing the view goes back to the reading position`, !s.view && s.card && Math.abs(s.top - before) < 40, `${before} then ${s.top}`);
  await page.screenshot({ path: `${OUT}/${shot}-3-closed.png` });

  // The card alone comes back too.
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(5000);
  s = await state(page);
  check(`${name}: a full page load brings the open card back, with no view`, s.card && !s.view);
  check(`${name}: no page error`, errors.length === 0, errors[0] ?? "");
  await context.close();
}

/** The assistant panel: a message moves neither the panel nor the article. */
async function panel() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const tray = page.locator('[data-track-surface="tray"]');
  const panelState = () =>
    page.evaluate(() => {
      const tray = document.querySelector('[data-track-surface="tray"]');
      return {
        list: !!tray?.querySelector('[data-track="assistant-conversation-open"], [data-conversation-group]'),
        text: tray?.innerText ?? "",
        top: document.querySelector("[data-reader-root]")?.scrollTop ?? -1,
        inBox: document.activeElement?.matches('[data-track-surface="tray"] textarea') === true,
      };
    });
  await open(page, DOC);
  // Mid-document: at the document's end the pane's own growth (the hint row
  // under it goes after a while) moves the last screen.
  await page.mouse.move(400, 500);
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const pane = document.querySelector("[data-reader-root]");
    pane.scrollTop = Math.round((pane.scrollHeight - pane.clientHeight) / 2);
  });
  await page.waitForTimeout(600);
  await page.click('nav [data-track="assistant"]');
  await page.waitForTimeout(2500);
  const question = `Panel question ${Date.now()}`;
  await tray.locator('[data-track="assistant-new-conversation"]').first().click();
  await page.waitForTimeout(500);
  // With the tray open: the tray's own width moves the article's lines.
  const before = (await panelState()).top;
  await tray.locator("textarea").first().click();
  await page.keyboard.type(question);
  await page.keyboard.press("Enter");
  let held = true;
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(500);
    const s = await panelState();
    if (s.list || !s.text.includes(question) || s.top !== before || !s.inBox) {
      if (held && process.env.DEBUG) console.log(i, JSON.stringify({ ...s, text: s.text.slice(0, 200), before }));
      held = false;
    }
  }
  check("panel: a message keeps the conversation on screen, the focus in the box, and the article in place", held);
  await page.screenshot({ path: `${OUT}/panel-sent.png` });
  await context.close();
}

/** The Extract page, the graph, and the Stitch box after a full page load. */
async function pages() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await open(page, DOC);
  await page.evaluate((documentId) => {
    window.dispatchEvent(new CustomEvent("dissect:open-distillation", { detail: { documentId, distillationId: null } }));
  }, DOC);
  await page.waitForSelector('[data-track="distill-page-close"]');
  await page.evaluate(() => document.querySelector("[data-reader-root]").scrollBy({ top: 600 }));
  await page.waitForTimeout(400);
  check("extract: a scroll of the pane under the page leaves the page in place", (await page.evaluate(() => document.querySelector("[data-reader-root]").scrollTop)) === 0);
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(4000);
  check("extract: a full page load keeps the Extract page open", (await page.locator('[data-track="distill-page-close"]').count()) === 1);
  await page.screenshot({ path: `${OUT}/extract-after-load.png` });
  await page.locator('[data-track="distill-page-close"]').click();
  await page.waitForTimeout(800);
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(3000);
  check("extract: closed, it stays closed after a load", (await page.locator('[data-track="distill-page-close"]').count()) === 0);

  await page.locator('[data-track="graph"]').first().click();
  await page.waitForSelector(".graph-overlay-in");
  await page.locator('[data-track="stitch-expand"]').first().click();
  await page.waitForSelector('[data-track="stitch-send"]');
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(4000);
  check("graph: a full page load keeps the graph open", (await page.locator(".graph-overlay-in").count()) === 1);
  check("stitch: a full page load keeps the Stitch box open", (await page.locator('[data-track="stitch-send"]').count()) === 1);
  await page.screenshot({ path: `${OUT}/graph-stitch-after-load.png` });
  await context.close();
}

try {
  if (process.env.ONLY !== "panel") await conversationView("reader", DOC, "reader");
  if (!process.env.ONLY) await conversationView("page editor", BLANK, "page-editor");
  if (!process.env.ONLY || process.env.ONLY === "panel") await panel();
  if (!process.env.ONLY) await pages();
} catch (e) {
  console.log(`CRASH ${String(e).split("\n")[0]}`);
  failed++;
}
await browser.close();
console.log(failed === 0 ? "\nall checks passed" : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
