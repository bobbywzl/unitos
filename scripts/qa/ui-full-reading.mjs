// Full reading (SPEC.md §6): a document read in Normal view has the window.
// The top bar, the rail of the folded tray, and the page editor's header in
// Viewing are away; the pointer at the window's top edge brings them back
// over the document, and no word moves; the pointer back on the document, or
// a scroll down, sends them away. A document in Editing keeps its bars.
//
// Usage: NB=<project> IMPORT=<pageless import> ARTICLE=<block reader document> BLANK=<blank document>
//   node scripts/qa/ui-full-reading.mjs <outDir>
// Env: QA_BASE (default http://localhost:3111). Each document long enough to scroll.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const [OUT = "."] = process.argv.slice(2);
const { NB, IMPORT, ARTICLE, BLANK } = process.env;
const BASE = process.env.QA_BASE ?? "http://localhost:3111";
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium" });
const W = 1500;
const H = 900;

const PARA = ".docs-page p, article.reader-prose [data-block-id]";
async function open(doc, theme) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  if (theme) await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
  await page.goto(`${BASE}/n/${NB}?doc=${doc}`, { waitUntil: "networkidle" });
  await page.waitForSelector(PARA);
  await page.waitForTimeout(2500);
  return page;
}
// Where the bars and a paragraph of the document stand.
const read = (page) =>
  page.evaluate((sel) => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), seen: style.visibility !== "hidden" && style.opacity !== "0" };
    };
    const all = document.querySelectorAll(sel);
    const el = all[Math.min(6, all.length - 1)];
    const column = el.closest("[data-docs-page], article") ?? el;
    return {
      top: rect(document.querySelector("[data-full-bar='top']")),
      rail: rect(document.querySelector("[data-full-bar='rail']")),
      docs: rect(document.querySelector(".docs-header-in")),
      pane: rect(document.querySelector("[data-reader-root]")),
      para: rect(el),
      column: rect(column),
      full: document.querySelector("[data-workspace]").hasAttribute("data-full-reading"),
    };
  }, PARA);
const same = (a, b) => a.top === b.top && a.left === b.left && a.right === b.right;

for (const [name, doc] of [["import", IMPORT], ["article", ARTICLE]]) {
  if (!doc) continue;
  const page = await open(doc);
  const rest = await read(page);
  check(`${name}: full reading is on`, rest.full);
  check(`${name}: the top bar is away`, rest.top.bottom <= 0, `bottom ${rest.top.bottom}`);
  check(`${name}: the rail is away`, rest.rail.left >= W, `left ${rest.rail.left}`);
  check(`${name}: the pane fills the window`, rest.pane.top === 0 && rest.pane.left === 0 && rest.pane.right === W && rest.pane.bottom >= H - 40, JSON.stringify(rest.pane));
  check(`${name}: the text fills the pane`, rest.column.left <= 48 && rest.column.right >= W - 64, `${rest.column.left} to ${rest.column.right}`);
  if (rest.docs) check(`${name}: the page editor's header is away`, !rest.docs.seen);
  await page.screenshot({ path: `${OUT}/${name}-1-rest.png` });

  // The pointer at the top edge brings the bars back; no word moves.
  await page.mouse.move(700, 300);
  await page.mouse.move(700, 4);
  await page.waitForTimeout(600);
  const shown = await read(page);
  check(`${name}: the top edge shows the top bar`, shown.top.top === 0 && shown.top.bottom === 68 && shown.top.right === W - 52, JSON.stringify(shown.top));
  check(`${name}: the top edge shows the rail`, shown.rail.right === W, `right ${shown.rail.right}`);
  if (shown.docs) check(`${name}: the page editor's header shows under the top bar`, shown.docs.seen && shown.docs.top === 68, JSON.stringify(shown.docs));
  check(`${name}: no word moved`, same(rest.para, shown.para), `${JSON.stringify(rest.para)} / ${JSON.stringify(shown.para)}`);
  await page.screenshot({ path: `${OUT}/${name}-2-bars.png` });

  // The pointer on a bar keeps them; back on the document they leave.
  await page.mouse.move(700, 40);
  await page.waitForTimeout(700);
  check(`${name}: the bars stay under the pointer`, (await read(page)).top.top === 0);
  await page.mouse.move(700, 500);
  await page.waitForTimeout(900);
  const back = await read(page);
  check(`${name}: the bars leave when the pointer is on the document`, back.top.bottom <= 0 && back.rail.left >= W);
  check(`${name}: no word moved after`, same(rest.para, back.para));

  // A pointer that touches the edge and is back on the document at once
  // brings nothing.
  await page.mouse.move(700, 4);
  await page.mouse.move(700, 300);
  await page.waitForTimeout(500);
  check(`${name}: a touch of the edge shows nothing`, (await read(page)).top.bottom <= 0);

  // A fast pointer passes the edge between two events and goes out of the
  // window through its top: the bars show, and stay until it is back.
  const out = (y) =>
    page.evaluate((y) => {
      document.documentElement.dispatchEvent(new PointerEvent("pointerleave", { clientX: 700, clientY: y }));
      document.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, clientX: 700, clientY: y }));
    }, y);
  await page.mouse.move(700, 120);
  await out(-6);
  await page.waitForTimeout(500);
  check(`${name}: out through the top edge shows the bars`, (await read(page)).top.top === 0);
  await page.waitForTimeout(800);
  check(`${name}: the bars stay while the pointer is out`, (await read(page)).top.top === 0);
  // The bars leave as one move: part of the way 80 ms in, nothing gone at once.
  await page.mouse.move(700, 500);
  await page.waitForTimeout(300 + 80);
  const mid = await read(page);
  check(`${name}: the top bar slides away`, mid.top.bottom > 0 && mid.top.bottom < 68, `bottom ${mid.top.bottom}`);
  if (mid.docs) check(`${name}: the page editor's header slides away with it`, mid.docs.seen && mid.docs.top < 68, JSON.stringify(mid.docs));
  await page.waitForTimeout(700);
  check(`${name}: the bars are away after`, (await read(page)).top.bottom <= 0);
  // Out through a side sends nothing.
  await out(400);
  await page.waitForTimeout(400);
  check(`${name}: out through a side shows nothing`, (await read(page)).top.bottom <= 0);

  // A scroll down sends the bars away at once, pointer still at the edge.
  await page.mouse.move(700, 4);
  await page.waitForTimeout(500);
  check(`${name}: bars shown before the scroll`, (await read(page)).top.top === 0);
  await page.evaluate(() => document.querySelector("[data-reader-root]").scrollBy(0, 400));
  await page.waitForTimeout(500);
  check(`${name}: a scroll down sends the bars away`, (await read(page)).top.bottom <= 0);
  await page.screenshot({ path: `${OUT}/${name}-3-scrolled.png` });

  // The rail opens the tray; the open tray keeps its rail, the top bar stays away.
  await page.mouse.move(700, 4);
  await page.waitForTimeout(500);
  await page.locator("[data-full-bar='rail'] [data-track='notes']").click();
  await page.waitForTimeout(600);
  await page.mouse.move(400, 500);
  await page.waitForTimeout(900);
  const tray = await read(page);
  check(`${name}: the open tray keeps its rail`, tray.rail.right === W && tray.pane.right < W - 200, JSON.stringify(tray.rail));
  check(`${name}: the top bar is away beside the open tray`, tray.top.bottom <= 0);
  await page.screenshot({ path: `${OUT}/${name}-4-tray.png` });
  check(`${name}: no page error`, page.errors.length === 0, page.errors.join(" | "));
  await page.close();
}

// Dark theme: the bars over the document.
if (IMPORT) {
  const page = await open(IMPORT, "dark");
  await page.mouse.move(700, 300);
  await page.mouse.move(700, 4);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/import-2-bars-dark.png` });
  await page.close();
}

// Editing: the page editor's mode menu moves the document out of full
// reading and back.
if (IMPORT) {
  const page = await open(IMPORT);
  await page.mouse.move(700, 300);
  await page.mouse.move(700, 4);
  await page.waitForTimeout(600);
  await page.locator(".docs-mode-pill").click();
  await page.waitForTimeout(300);
  const item = page.locator("[data-docs-menu] [data-track='docs:mode:editing']");
  const box = await item.boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2, { steps: 5 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/import-5-mode-menu.png` });
  check("import: the bars stay while the mode menu is open", (await read(page)).top.top === 0);
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await page.waitForTimeout(800);
  const editing = await read(page);
  check("import: Editing ends full reading", !editing.full && editing.top.top === 0 && editing.pane.top === 68 && editing.docs.seen && editing.docs.top === 68, JSON.stringify(editing.docs));
  await page.mouse.move(700, 500);
  await page.waitForTimeout(900);
  check("import: Editing keeps its bars", (await read(page)).top.top === 0);
  await page.screenshot({ path: `${OUT}/import-6-editing.png` });
  await page.locator(".docs-mode-pill").click();
  await page.locator("[data-docs-menu] [data-track='docs:mode:viewing']").click();
  await page.mouse.move(700, 500);
  await page.waitForTimeout(1200);
  const again = await read(page);
  check("import: Viewing is full reading again", again.full && again.top.bottom <= 0 && again.pane.top === 0);
  check("import: no page error in the mode switch", page.errors.length === 0, page.errors.join(" | "));
  await page.keyboard.press("Escape");
  await page.close();
}
if (BLANK) {
  const page = await open(BLANK);
  const state = await read(page);
  check("blank: a document in Editing keeps its bars", !state.full && state.top.top === 0 && state.pane.top === 68 && state.rail.right === W, JSON.stringify(state.top));
  await page.screenshot({ path: `${OUT}/blank-1-editing.png` });
  await page.close();
}

await browser.close();
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
