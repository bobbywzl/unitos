// Where annotations overlap, every one's color shows, and a highlight asks
// for no label (SPEC.md §6). In the block reader and in the page editor: a
// sage highlight over a sentence, then Explain on words inside it. The words
// under both keep the highlight's fill (an inset shadow) with the card open
// and closed, the corners between the stretches are square, no label box
// opens, and the highlight's card has no Label button.
//
// Usage: DATABASE_URL=... NB=<notebook> DOC=<article> node scripts/qa/ui-overlap-colors.mjs
// Expects the server on PORT (default 3111) and the model mock
// (scripts/qa/mock-kimi.mjs). Screenshots land in SHOT_DIR (default .).
import { chromium } from "playwright-core";

const { NB, DOC } = process.env;
const base = `http://localhost:${process.env.PORT ?? "3111"}`;
const SHOT = process.env.SHOT_DIR ?? ".";
let failed = false;
const check = (name, ok, detail = "") => {
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium" });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();

// Selects `text` inside the first `selector` that holds it, then lets go of
// the mouse there: the reader opens its toolbar on the mouseup.
async function select(selector, text) {
  const found = await page.evaluate(
    ({ selector, text }) => {
      for (const el of document.querySelectorAll(selector)) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const nodes = [];
        let all = "";
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          nodes.push([n, all.length]);
          all += n.data;
        }
        const at = all.indexOf(text);
        if (at < 0) continue;
        const point = (offset) => {
          const [node, start] = nodes.findLast(([, s]) => s <= offset);
          return [node, offset - start];
        };
        const range = document.createRange();
        range.setStart(...point(at));
        const [endNode, endOffset] = point(at + text.length - 1);
        range.setEnd(endNode, endOffset + 1);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        return true;
      }
      return false;
    },
    { selector, text },
  );
  if (!found) throw new Error(`"${text}" is not in ${selector}`);
  await page.waitForTimeout(600);
}

// The marks that hold `inner` and the words before it, as the browser draws them.
const marks = (root, inner, before) =>
  page.evaluate(
    ({ root, inner, before }) => {
      const all = [...document.querySelectorAll(`${root} :is(mark, [data-unitos-mark])`)];
      const read = (el) => {
        if (!el) return null;
        const style = getComputedStyle(el);
        return {
          className: el.className,
          shadow: style.boxShadow,
          background: style.backgroundColor,
          left: style.borderTopLeftRadius,
          right: style.borderTopRightRadius,
        };
      };
      return {
        inner: read(all.find((el) => el.textContent.trim() === inner)),
        before: read(all.find((el) => el.textContent.trimEnd().endsWith(before))),
      };
    },
    { root, inner, before },
  );

async function run(name, root, sentence, inner, before) {
  await select(root, sentence);
  await page.locator('[data-track="highlight:sage"]').first().click();
  await page.waitForTimeout(900);
  check(`${name}: a highlight asks for no label`, (await page.locator("[data-hue-label]").count()) === 0);
  await page.keyboard.press("Escape");
  await select(root, inner);
  await page.locator('[data-track="explain"]').first().click();
  await page.waitForFunction(() => document.body.innerText.includes("Mock explanation"), null, { timeout: 30000 });
  await page.waitForSelector(`${root} .tool-mark-explain`, { timeout: 60000 });
  await page.waitForTimeout(800);
  const open = await marks(root, inner, before);
  check(`${name}: card open, the words keep the highlight's fill`, /inset/.test(open.inner?.shadow ?? ""), open.inner?.shadow);
  await page.screenshot({ path: `${SHOT}/${name}-1-card-open.png` });
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 400);
  await page.waitForTimeout(800);
  const closed = await marks(root, inner, before);
  check(`${name}: card closed, the mark is the tool's`, /tool-mark/.test(closed.inner?.className ?? ""), closed.inner?.className);
  check(`${name}: card closed, the words keep the highlight's fill`, /inset/.test(closed.inner?.shadow ?? ""), closed.inner?.shadow);
  check(`${name}: square corners where the fill runs on`, closed.inner?.left === "0px" && closed.inner?.right === "0px" && closed.before?.right === "0px", JSON.stringify([closed.inner?.left, closed.inner?.right, closed.before?.right]));
  check(`${name}: the highlight's start stays round`, closed.before?.left === "4px", closed.before?.left);
  await page.screenshot({ path: `${SHOT}/${name}-2-card-closed.png` });
  // The highlight's card: no Label button.
  await page.locator(`${root} .hl-sage`).first().click();
  await page.waitForTimeout(700);
  check(`${name}: the highlight's card has no Label button`, (await page.locator('[data-track="highlight-color-label"]').count()) === 0);
  await page.screenshot({ path: `${SHOT}/${name}-3-highlight-card.png` });
  await page.keyboard.press("Escape");
}

// ── The block reader ──
await page.goto(`${base}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120000 });
await page.waitForSelector("article.reader-prose [data-block-id]", { timeout: 30000 });
const para = await page.evaluate(() => {
  const el = [...document.querySelectorAll("article.reader-prose p[data-block-id], article.reader-prose [data-block-id] p")].filter((p) => p.textContent.split(" ").length > 14)[1];
  const block = el.closest("[data-block-id]");
  return { id: block.getAttribute("data-block-id"), words: el.textContent.split(" ").slice(0, 12) };
});
await run("reader", `[data-block-id="${para.id}"]`, para.words.slice(1, 11).join(" "), para.words.slice(5, 7).join(" "), para.words[4]);

// ── The page editor ──
const blank = await (
  await fetch(`${base}/api/documents/blank`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ notebookId: NB, title: "Overlap colors (QA)" }),
  })
).json();
await page.goto(`${base}/n/${NB}?doc=${blank.id}`, { waitUntil: "networkidle", timeout: 120000 });
const editor = "[data-docs-editor] .ProseMirror";
await page.waitForSelector(editor, { timeout: 30000 });
await page.locator(editor).click();
await page.keyboard.type("LPs participate through positions and, to a greater extent, through co-investment into the companies themselves. Fund I is a 2027 vintage.");
await page.waitForTimeout(1500);
await run("page-editor", editor, "participate through positions and, to a greater extent, through co-investment into the companies themselves.", "co-investment", "through");
await fetch(`${base}/api/documents/${blank.id}`, { method: "DELETE" });

await browser.close();
process.exit(failed ? 1 : 0);
