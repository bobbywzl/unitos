// A region on an Original page reads the PDF's words under it: the
// annotation's quote is those words and its row is the row that holds them.
// NB=<project> DOC=<PDF import> node scripts/qa/ui-original-words.mjs <outDir>
// DOC is the PDF scripts/qa/original-words-pdf.py makes. The mock model
// (MOCK_ANSWERS) answers "What does this say" with {reply, actions: []}.
// Run on a document with no region yet; needs DATABASE_URL to read the rows.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { PrismaClient } = require("@prisma/client");
const out = process.argv[2];
const { NB: nb, DOC: doc } = process.env;
const base = process.env.QA_BASE ?? "http://localhost:3111";
const db = new PrismaClient();
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await b.newContext({ viewport: { width: Number(process.env.W) || 1728, height: 1000 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("pageerror", e.message));
await page.addInitScript(([d]) => {
  sessionStorage.setItem(`unitos-docs-original:${d}`, "1");
  localStorage.setItem("unitos-full-reading", "0");
  if (!localStorage.getItem("unitos-original-tool")) localStorage.setItem("unitos-original-tool", "box");
}, [doc]);
await page.goto(`${base}/n/${nb}?doc=${doc}`, { waitUntil: "networkidle" });
const layer = page.locator(".docs-original-layer").first();
await layer.waitFor({ timeout: 60000 });
await page.waitForTimeout(1500);
const card = page.locator("[data-original-card]");
let pass = 0;
let fail = 0;
const check = (name, ok, got) => {
  if (ok) pass++;
  else fail++;
  console.log(ok ? "ok  " : "FAIL", name, ok ? "" : JSON.stringify(got));
};
// A point in percent of the page, in the window's px.
const at = async (x, y) => {
  const o = await layer.boundingBox();
  return [o.x + (x / 100) * o.width, o.y + (y / 100) * o.height];
};
const drag = async (x1, y1, x2, y2) => {
  await layer.scrollIntoViewIfNeeded();
  const [ax, ay] = await at(x1, y1);
  const [bx, by] = await at(x2, y2);
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move((ax + bx) / 2, (ay + by) / 2, { steps: 4 });
  await page.mouse.move(bx, by, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(500);
};
const tool = async (name) => {
  await page.evaluate((n) => localStorage.setItem("unitos-original-tool", n), name);
  await page.reload({ waitUntil: "networkidle" });
  await layer.waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
};
const newest = async () => {
  const source = await db.source.findFirst({
    where: { documentId: doc, page: { not: null } },
    orderBy: { note: { createdAt: "desc" } },
    select: { quotedText: true, page: true, blockId: true, note: { select: { content: true } } },
  });
  if (!source) return null;
  const block = await db.block.findUnique({ where: { id: source.blockId }, select: { text: true } });
  return { ...source, block: { text: block?.text ?? "" } };
};

// Box around one row of the table, a comment.
await drag(36, 65.4, 64, 67.4);
await page.screenshot({ path: `${out}/1-box-on-a-table-row.png` });
await card.locator("textarea").fill("The outlier");
await card.locator("[data-track=original-comment]").click();
await page.waitForTimeout(1500);
let s = await newest();
check("box: the quote is the row's words", s?.quotedText === "Austin 7.8% -2.0%", s);
check("box: the row is the cell that holds them", s?.block.text === "Austin", s);

// Highlighter along one line of a paragraph: click, move, click.
await tool("highlighter");
{
  const [ax, ay] = await at(13, 31);
  const [bx, by] = await at(52, 31);
  await page.mouse.click(ax, ay);
  await page.mouse.move((ax + bx) / 2, ay, { steps: 6 });
  await page.mouse.move(bx, by, { steps: 6 });
  await page.mouse.click(bx, by);
  await page.waitForTimeout(500);
}
await page.screenshot({ path: `${out}/2-highlighter-on-one-line.png` });
await card.locator("[data-track='original-highlight:gold']").click();
await page.waitForTimeout(1500);
s = await newest();
check("highlighter: the quote is the painted words of the one line", /^This lock-in effect removes existing homes/.test(s?.quotedText ?? "") && !/Owners|volume/.test(s?.quotedText ?? ""), s);
check("highlighter: the highlight's text is the words", s?.note.content === s?.quotedText, s);
check("highlighter: the row is the paragraph", /^Owners with a fixed mortgage/.test(s?.block.text ?? ""), s);

// Lasso around the chart, Ask: no row holds a chart, the words are its labels.
await tool("lasso");
{
  await layer.scrollIntoViewIfNeeded();
  const points = [[15, 40], [45, 39.5], [70, 39.5], [72, 50], [72, 59], [40, 59.5], [14, 59.5], [14, 50], [15, 40.5]];
  const [sx, sy] = await at(...points[0]);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  for (const p of points.slice(1)) {
    const [x, y] = await at(...p);
    await page.mouse.move(x, y, { steps: 5 });
  }
  await page.mouse.up();
  await page.waitForTimeout(500);
}
await card.locator("textarea").fill("What does this say?");
await card.locator("[data-track=original-ask]").click();
await card.locator("[data-original-turn=assistant]").waitFor({ timeout: 60000 });
await page.waitForTimeout(900);
await page.screenshot({ path: `${out}/3-lasso-on-the-chart.png` });
s = await newest();
check("lasso: the quote is the chart's words", /2021 2022 2023 2024/.test(s?.quotedText ?? "") && /Mortgage rate index by year/.test(s?.quotedText ?? "") && !/Metro|Rental/.test(s?.quotedText ?? ""), s);

// The Annotations tab: the quote symbol's tooltip is the words.
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.locator('[data-track="annotations"]').first().click();
await page.waitForTimeout(1500);
const symbol = page.locator('.kind-box-quote[data-tip*="Austin 7.8% -2.0%"]');
check("the comment's quote symbol shows the words", (await symbol.count()) === 1, null);
if (await symbol.count()) await symbol.hover();
await page.waitForTimeout(600);
await page.screenshot({ path: `${out}/4-annotations.png` });

console.log(`${pass} passed, ${fail} failed`);
await db.$disconnect();
await b.close();
process.exit(fail ? 1 : 0);
