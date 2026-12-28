// A conversation at a link's end (SPEC.md §13), in a real browser: an open
// link shows one box per message, each named You or Assistant, with the
// answer's citations; a citation opens the reader at its block.
//
//   node scripts/qa/ui-link-conversation.mjs <notebookId> <q116> <q416> [outDir]
//
// The project is scripts/qa/seed-graph.mjs's with scripts/qa/seed-graph-notes.mjs
// run on it. This script adds one assistant conversation and one continued
// explanation on the quote of a link, and removes them at the end. The app
// runs on :3311 with sign-in off, and DATABASE_URL is set for the script.
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.QA_PLAYWRIGHT ?? "playwright-core");
const [NB, Q116, Q416, OUT = "scripts/qa/out"] = process.argv.slice(2);
if (!NB || !Q116 || !Q416) {
  console.error("usage: node scripts/qa/ui-link-conversation.mjs <notebookId> <q116> <q416> [outDir]");
  process.exit(2);
}
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const db = new PrismaClient();
const link = await db.docLink.findFirstOrThrow({ where: { fromDocumentId: Q416, toDocumentId: Q116, toNoteId: { not: null } } });
const section = await db.section.findFirstOrThrow({ where: { notebookId: NB, hidden: true } });
const cited = await db.block.findFirstOrThrow({ where: { documentId: Q116, order: 6 } });
const source = {
  documentId: Q116,
  blockId: link.toBlockId,
  startOffset: link.toStartOffset,
  endOffset: link.toEndOffset,
  quotedText: link.toQuotedText,
  prefix: "",
  suffix: "",
};
const chat = await db.note.create({
  data: {
    sectionId: section.id,
    documentId: Q116,
    order: 90,
    derivationType: "SYNTHESIS",
    content: `**Reader:** what is this\n\n**Assistant:** It is a promise to hold costs. In the context of [block ${cited.id}], it refers to:\n\n- data centers\n- machines\n\n**Reader:** was it kept?\n\n**Assistant:** Not in the first year.`,
    sources: { create: [source] },
  },
});
const tool = await db.note.create({
  data: {
    sectionId: section.id,
    documentId: Q116,
    order: 91,
    derivationType: "EXPLAIN",
    content: "Discipline on costs means spending grows slower than revenue.",
    conversation: [
      { role: "user", content: "since when?" },
      { role: "assistant", content: "Since the first quarter of 2016." },
    ],
    sources: { create: [source] },
  },
});

const browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM ?? "/opt/pw-browsers/chromium", headless: true });
try {
  for (const [name, viewport, dark] of [
    ["desktop", { width: 1440, height: 1100 }, false],
    ["dark", { width: 1440, height: 1100 }, true],
    ["phone", { width: 393, height: 852 }, false],
  ]) {
    // The graph opens at a wide window; a phone's width comes after.
    const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
    if (dark) await context.addInitScript(() => localStorage.setItem("theme", "dark"));
    const page = await context.newPage();
    await page.goto(`${BASE}/n/${NB}?doc=${Q416}&graph=1`, { waitUntil: "networkidle", timeout: 120_000 });
    const node = page.locator(`[data-graph-node="${Q416}"]`).first();
    if (!(await node.count())) await page.locator('[data-track="graph"]').first().click();
    await node.waitFor({ timeout: 60_000 });
    await page.waitForTimeout(800);
    await node.click();
    const row = page.locator(`[data-link-panel] [data-link-row="${link.id}"]`);
    await row.locator("button").first().click();
    await page.setViewportSize(viewport);
    const box = row.locator(`[data-link-note="${chat.id}"]`);
    await box.waitFor();
    const turns = await box.locator("[data-link-turn]").evaluateAll((els) => els.map((e) => [e.dataset.linkTurn, e.innerText]));
    check(`${name}: one box per message, oldest first`, turns.map((x) => x[0]).join(" ") === "user assistant user assistant", turns.map((x) => x[0]).join(" "));
    check(`${name}: each box is named You or Assistant`, turns.every(([role, text]) => text.startsWith(role === "user" ? "You" : "Assistant")));
    check(`${name}: no transcript labels in the words`, turns.every(([, text]) => !/Reader:|Assistant:|\*\*/.test(text)));
    check(`${name}: the answer keeps its list`, (await box.locator("[data-link-turn] li").count()) === 2);
    const more = row.locator(`[data-link-note="${tool.id}"]`);
    check(`${name}: a continued explanation shows its output, then its messages`, /slower than revenue/.test(await more.innerText()) && (await more.locator("[data-link-turn]").count()) === 2);
    check(`${name}: no box is wider than the card`, await box.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await box.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/link-conversation-${name}.png` });
    if (name === "desktop") {
      await box.locator("button", { hasText: "¶" }).click();
      await page.waitForURL(new RegExp(`doc=${Q116}`), { timeout: 60_000 }).catch(() => {});
      check("desktop: a citation opens the reader at its document", page.url().includes(`doc=${Q116}`), page.url());
    }
    await context.close();
  }
} finally {
  await browser.close();
  await db.note.deleteMany({ where: { id: { in: [chat.id, tool.id] } } });
  await db.$disconnect();
}
console.log(failed === 0 ? "\nAll checks pass." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
