// Segments that do not touch in one annotation (SPEC.md §5, Passages): Ctrl
// (⌘ on a Mac) held through a drag joins its words to the selection the
// toolbar is open on. In the block reader and in the page editor: two
// segments of one paragraph and a segment of the next, the tint on every segment,
// one highlight with three sources, and the words between them unmarked.
// The highlight's card open, Ctrl held through a drag adds words to it.
// Then Explain on two joined segments: one annotation, two sources.
//
// Usage: DATABASE_URL=... NB=<notebook> DOC=<article> node scripts/qa/ui-join-selection.mjs
// Expects the server on PORT (default 3111) and the model mock
// (scripts/qa/mock-kimi.mjs, an answer for "Explain"). Screenshots land in
// SHOT_DIR (default .). Use a document with no annotation on its paragraphs.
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

// Where `text` is drawn inside the first `selector` that holds it: the
// points a drag starts and ends at.
async function ends(selector, text) {
  const box = await page.evaluate(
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
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        const first = rects[0];
        const last = rects[rects.length - 1];
        return { x1: first.left + 1, y1: first.top + first.height / 2, x2: last.right - 1, y2: last.top + last.height / 2 };
      }
      return null;
    },
    { selector, text },
  );
  if (!box) throw new Error(`"${text}" is not in ${selector}`);
  return box;
}

// A drag over `text` with the mouse; `join` holds Ctrl through it.
async function drag(selector, text, join = false) {
  const { x1, y1, x2, y2 } = await ends(selector, text);
  if (join) await page.keyboard.down("Control");
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move((x1 + x2) / 2, y2, { steps: 4 });
  await page.mouse.move(x2, y2, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  if (join) await page.keyboard.up("Control");
  await page.waitForTimeout(500);
}

const tinted = (root) =>
  page.evaluate((root) => [...document.querySelectorAll(`${root} .selection-mark`)].map((el) => el.textContent).join("|"), root);
const marked = (root, cls) =>
  page.evaluate(({ root, cls }) => [...document.querySelectorAll(`${root} .${cls}`)].map((el) => el.textContent).join("|"), { root, cls });
let docId = DOC;

async function sourcesOf(match) {
  const { execSync } = await import("node:child_process");
  const sql = `select n.id, count(s.id) from "Note" n join "Source" s on s."noteId" = n.id where s."documentId" = '${docId}' and ${match} group by n.id`;
  return execSync(`psql "${process.env.DATABASE_URL}" -Atc "${sql.replaceAll('"', '\\"')}"`).toString().trim().split("\n").filter(Boolean);
}

async function run(name, root, a, b, c, d, e, f) {
  // Three segments: a and b in one paragraph, c in the next.
  await drag(root, a);
  check(`${name}: the toolbar opens on the first segment`, (await page.locator("[data-selection-popover]").count()) > 0);
  await drag(root, b, true);
  await drag(root, c, true);
  const tint = await tinted(root);
  check(`${name}: the tint is on the three segments`, tint.replaceAll("|", "").includes(a) || [a, b, c].every((segment) => tint.includes(segment.slice(0, 8))), tint);
  check(`${name}: the toolbar is open`, (await page.locator("[data-selection-popover]").count()) > 0);
  await page.screenshot({ path: `${SHOT}/${name}-1-three-segments-selected.png` });
  await page.locator('[data-track="highlight:sage"]').first().click();
  // The stored copy is in: every segment's mark knows its source.
  await page.waitForFunction(
    (root) => {
      const segments = [...document.querySelectorAll(`${root} .hl-sage`)];
      return segments.length >= 3 && segments.every((el) => el.getAttribute("data-source-id"));
    },
    root,
    { timeout: 30000 },
  );
  await page.waitForTimeout(600);
  const sage = await marked(root, "hl-sage");
  check(`${name}: the highlight covers the three segments`, [a, b, c].every((segment) => sage.includes(segment)), sage);
  check(`${name}: the words between the segments carry no mark`, sage.replaceAll("|", "").length === (a + b + c).length, `${sage.replaceAll("|", "").length} vs ${(a + b + c).length}`);
  const rows = await sourcesOf(`n.color = 'sage'`);
  check(`${name}: one highlight with three sources`, rows.length === 1 && rows[0].endsWith("|3"), rows.join(" "));
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 400);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOT}/${name}-2-one-highlight.png` });
  // A click on one segment opens the one card.
  await page.mouse.click(...Object.values(await ends(root, e)).slice(0, 2));
  await page.waitForTimeout(400);
  await page.locator(`${root} .hl-sage`).last().click();
  await page.waitForTimeout(700);
  check(`${name}: a click on a segment opens the card`, (await page.locator("[data-annotation-card]").count()) > 0);
  await page.screenshot({ path: `${SHOT}/${name}-3-card.png` });
  // The card open: Ctrl held through a drag adds the words to the highlight.
  await drag(root, f, true);
  await page.waitForTimeout(6000);
  const more = await marked(root, "hl-sage");
  check(`${name}: the added words carry the highlight`, more.includes(f), more);
  const added = await sourcesOf(`n.color = 'sage'`);
  check(`${name}: the highlight has four sources`, added.length === 1 && added[0].endsWith("|4"), added.join(" "));
  const pure = await sourcesOf(`n.color = 'sage' and n.content like '%${f}%' and n.content like '%${a}%'`);
  check(`${name}: the highlight holds no comment, its content is the quote of the four segments`, pure.length === 1, pure.join(" "));
  check(`${name}: no comment chip on the highlight`, (await page.locator(`${root} .mark-chip-comment`).count()) === 0);
  check(`${name}: the card stays open`, (await page.locator("[data-annotation-card]").count()) > 0);
  await page.screenshot({ path: `${SHOT}/${name}-3b-words-added.png` });
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 400);
  await page.waitForTimeout(400);

  // Explain on two segments.
  await drag(root, d);
  await drag(root, e, true);
  await page.locator('[data-track="explain"]').first().click();
  await page.waitForFunction(() => document.body.innerText.includes("Mock explanation"), null, { timeout: 30000 });
  await page.waitForSelector(`${root} .tool-mark-explain`, { timeout: 60000 });
  await page.waitForTimeout(800);
  const explain = await sourcesOf(`n."derivationType" = 'EXPLAIN'`);
  check(`${name}: Explain reads both segments, one annotation with two sources`, explain.length === 1 && explain[0].endsWith("|2"), explain.join(" "));
  await page.screenshot({ path: `${SHOT}/${name}-4-explain-two-segments.png` });
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 400);
  await page.waitForTimeout(400);

  // A drag with no key starts a new selection.
  await drag(root, a.slice(0, 6));
  await drag(root, e.slice(0, 6));
  const alone = await tinted(root);
  check(`${name}: a drag with no key starts a new selection`, !alone.includes(a.slice(0, 6)), alone);
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 400);
}

// ── The block reader ──
await page.goto(`${base}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120000 });
await page.waitForSelector("article.reader-prose [data-block-id]", { timeout: 30000 });
const paras = await page.evaluate(() =>
  [...document.querySelectorAll("article.reader-prose p[data-block-id], article.reader-prose [data-block-id] p")]
    .filter((p) => p.textContent.split(" ").length > 24)
    .slice(0, 2)
    .map((p) => p.textContent.split(" ")),
);
const [p1, p2] = paras;
await run(
  "reader",
  "article.reader-prose",
  p1.slice(1, 4).join(" "),
  p1.slice(8, 11).join(" "),
  p2.slice(2, 5).join(" "),
  p1.slice(14, 16).join(" "),
  p2.slice(9, 12).join(" "),
  p2.slice(15, 18).join(" "),
);

// ── The page editor ──
const blank = await (
  await fetch(`${base}/api/documents/blank`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ notebookId: NB, title: "Joined segments (QA)" }),
  })
).json();
docId = blank.id;
await page.goto(`${base}/n/${NB}?doc=${blank.id}`, { waitUntil: "networkidle", timeout: 120000 });
const editor = "[data-docs-editor] .ProseMirror";
await page.waitForSelector(editor, { timeout: 30000 });
await page.locator(editor).click();
await page.keyboard.type("LPs participate through positions and, to a greater extent, through co-investment into the companies themselves.");
await page.keyboard.press("Enter");
await page.keyboard.type("Fund I is a 2027 vintage with a ten year term and two one year extensions at the manager's choice.");
// The stored copy on screen: the marks paint from its rows.
await page.waitForTimeout(2500);
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(editor, { timeout: 30000 });
await run("page-editor", editor, "participate through", "greater extent", "2027 vintage", "co-investment", "ten year term", "one year extensions");
if (!process.env.KEEP) await fetch(`${base}/api/documents/${blank.id}`, { method: "DELETE" });

await browser.close();
process.exit(failed ? 1 : 0);
