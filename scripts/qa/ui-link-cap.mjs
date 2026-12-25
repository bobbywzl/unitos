// A command's links are few (SPEC.md §22), in a real browser against the
// stand-in model: the stand-in floods (MOCK-MANY: up to 15 links between two
// documents), and the route keeps STITCH_LINKS_MAX at the most, one per
// part of a document.
//
//   node scripts/qa/ui-link-cap.mjs <notebookId> <documentId> [outDir]
//
// The project is scripts/qa/seed-graph.mjs's. The app runs on :3311 with
// sign-in off and the stand-in model (scripts/qa/mock-kimi.mjs).
import { chromium } from "playwright-core";
import { PrismaClient } from "@prisma/client";

const [NB, DOC, OUT = "scripts/qa/out"] = process.argv.slice(2);
if (!NB || !DOC) {
  console.error("usage: node scripts/qa/ui-link-cap.mjs <notebookId> <documentId> [outDir]");
  process.exit(2);
}
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
const MAX = 8;
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const db = new PrismaClient();
const started = new Date();
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120_000 });
await page.locator('[data-track="graph"]').first().click();
const region = page.locator('[role="region"][aria-label="Assistant"]');
const box = region.locator("form[data-assistant-box] textarea");
await page.waitForTimeout(2500);
await box.fill("Link these documents MOCK-MANY");
await page.waitForTimeout(500);
await box.press("Enter");
await page.waitForFunction(() => /recommended links?/i.test(document.querySelector('[role="region"][aria-label="Assistant"]')?.textContent ?? ""), null, { timeout: 120_000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${OUT}/1-flood-capped.png` });

const said = Number([...((await region.textContent()) ?? "").matchAll(/(\d+) links? proposed/gi)].pop()?.[1] ?? NaN);
const made = await db.docLink.findMany({
  where: { recommended: true, createdAt: { gte: started }, fromDocument: { notebooks: { some: { notebookId: NB } } } },
  select: { id: true, reason: true, fromBlockId: true, toBlockId: true },
});
const flood = made.filter((l) => l.reason?.startsWith("Mock: flood"));
check(`the command stored ${MAX} links at the most`, made.length > 0 && made.length <= MAX, `${made.length} stored`);
check("the reply's count is the links stored", said === made.length, `${said} said`);
check("the flood was cut", flood.length < 14, `${flood.length} of the flood kept`);
check("no two links join the same two blocks", new Set(made.map((l) => [l.fromBlockId, l.toBlockId].sort().join("|"))).size === made.length);

await db.docLink.deleteMany({ where: { id: { in: made.map((l) => l.id) } } });
await db.$disconnect();
await browser.close();
console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
