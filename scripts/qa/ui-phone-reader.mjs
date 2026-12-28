// The phone's reader (SPEC.md §6): the phone menu and flip, on a phone-size
// screen with touch. Checks that the reader at rest shows no header and no
// bar, that a swipe, an edge tap, and the flip foot's arrows each move one
// screen with no line cut at either edge, that a finger drawn along a line
// still selects and opens the AI toolbar, that the menu's tiles open the
// sheet, and that Scroll puts the scroll back.
// Usage: node scripts/qa/ui-phone-reader.mjs <notebookId> <documentId> <outDir>
// The document needs a few screens of text (scripts/qa/seed.mjs is too short).
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const [NB, DOC, OUT] = process.argv.slice(2);
const BASE = process.env.QA_BASE ?? "http://localhost:3111";

const browser = await chromium.launch();
const context = await browser.newContext({ ...devices["iPhone 14"] });
const page = await context.newPage();
const failures = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures.push(name);
};
page.on("pageerror", (e) => check("no page error", false, e.message));
await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle" });
// The edit hint under the pane fades first.
await page.waitForTimeout(6500);
const cdp = await context.newCDPSession(page);
const drag = async (x0, y0, x1, y1) => {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= 8; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x0 + ((x1 - x0) * i) / 8, y: y0 + ((y1 - y0) * i) / 8 }],
    });
    await page.waitForTimeout(20);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(500);
};
// The pane's state, and whether a line of text is cut at either mask.
const state = () =>
  page.evaluate(() => {
    const root = document.querySelector("[data-reader-root]");
    const foot = document.querySelector("[data-flip-foot]");
    const top = document.querySelector("[data-flip-top]");
    let cut = 0;
    if (foot && top) {
      const from = top.getBoundingClientRect().bottom;
      const to = foot.getBoundingClientRect().top;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim() || node.parentElement.closest("[data-anchor-skip], button")) continue;
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          if (r.height === 0 || r.bottom < from - 40 || r.top > to + 40) continue;
          if ((r.top < from - 1 && r.bottom > from + 1) || (r.top < to - 1 && r.bottom > to + 1)) cut++;
        }
      }
    }
    return {
      top: root.scrollTop,
      flips: root.hasAttribute("data-flip"),
      cut,
      header: document.querySelector("header").offsetHeight,
      rail: document.querySelector('nav[data-nudge="rail"]').offsetHeight,
      picked: getSelection().toString(),
      toolbar: !!document.querySelector("[data-selection-popover]"),
    };
  });
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });

let s = await state();
check("at rest: no header, no bar, the pane flips", s.header === 0 && s.rail === 0 && s.flips);
check("first screen cuts no line", s.cut === 0, `${s.cut}`);
await shot("1-rest");
await page.locator("[data-track=flip-next]").tap();
await page.waitForTimeout(500);
const second = await state();
check("the arrow flips one screen", second.top > 300 && second.cut === 0, `${second.top}, cut ${second.cut}`);
await shot("2-second-screen");
await drag(200, 520, 200, 250);
const third = await state();
check("a swipe up flips one screen", third.top > second.top + 300 && third.cut === 0, `${third.top}, cut ${third.cut}`);
await drag(200, 250, 200, 520);
s = await state();
check("a swipe down shows the screen before", s.top === second.top, `${s.top}`);
await page.touchscreen.tap(375, 330);
await page.waitForTimeout(500);
s = await state();
check("a tap at the right edge flips forward", s.top === third.top, `${s.top}`);
await page.touchscreen.tap(12, 330);
await page.waitForTimeout(500);
s = await state();
check("a tap at the left edge flips back", s.top === second.top, `${s.top}`);
await page.touchscreen.tap(195, 330);
await page.waitForTimeout(500);
s = await state();
check("a tap in the middle flips nothing", s.top === second.top, `${s.top}`);
const lineY = await page.evaluate(() => {
  for (const el of document.querySelectorAll("[data-reader-root] [data-block-id]")) {
    const r = el.getBoundingClientRect();
    if (r.top > 120 && r.height > 60 && r.bottom < 560) return r.top + 14;
  }
  return 300;
});
await drag(60, lineY, 300, lineY + 1);
await page.waitForTimeout(600);
s = await state();
check("a finger along a line selects and opens the AI toolbar", s.picked.length > 5 && s.toolbar && s.top === second.top, s.picked.slice(0, 30));
await shot("3-selection-toolbar");
await page.keyboard.press("Escape");
await page.evaluate(() => getSelection().removeAllRanges());
await page.touchscreen.tap(195, 40);
await page.waitForTimeout(400);
await page.locator("[data-track=top-menu]").tap();
await page.waitForTimeout(600);
s = await state();
check("the menu brings the header back", s.header > 60);
await shot("4-menu");
await page.locator("[data-top-row][data-track=notes]").tap();
await page.waitForTimeout(900);
check("the Notes tile opens the sheet", await page.locator("aside [data-track=close]").isVisible());
await shot("5-notes-sheet");
await page.locator("aside [data-track=close]").tap();
await page.waitForTimeout(500);
await page.locator("[data-track=top-menu]").tap();
await page.waitForTimeout(400);
await page.locator("[data-track=flip-off]").tap();
await page.waitForTimeout(500);
await page.touchscreen.tap(195, 200);
await page.waitForTimeout(500);
s = await state();
check("Scroll puts the scroll back", !s.flips && s.header === 0);
await shot("6-scroll");
await browser.close();
if (failures.length > 0) {
  console.log(`${failures.length} failed`);
  process.exit(1);
}
