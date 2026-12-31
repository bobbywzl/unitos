// A link in the links panel reads like a note (SPEC.md §13): the title is a
// field an editor types over, the two ends under it, replies under them.
// Run: node scripts/qa/seed-graph.mjs (prints the project's id), then
//   node scripts/qa/ui-link-note.mjs <project> <outDir>
// (app on :3111 with sign-in on: GOOGLE_CLIENT_ID=mock GOOGLE_CLIENT_SECRET=mock SESSION_SECRET=x)
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
const { chromium } = createRequire(import.meta.url)("playwright");
const [PROJECT, OUT = "/tmp/link-note"] = process.argv.slice(2);
const BASE = process.env.QA_BASE ?? "http://localhost:3111";
const DARK = process.env.QA_DARK === "1";
mkdirSync(OUT, { recursive: true });
const db = new PrismaClient();
let failed = 0;
const check = (what, ok, got) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got ${JSON.stringify(got)}`}`);
};

// The account, its session, and the project as its own.
await db.user.upsert({ where: { id: "qa-link-note" }, update: {}, create: { id: "qa-link-note", email: "qa-link-note@example.com", name: "Dana" } });
await db.session.upsert({
  where: { token: "qa-link-note-session" },
  update: {},
  create: { token: "qa-link-note-session", userId: "qa-link-note", expiresAt: new Date(Date.now() + 86_400_000) },
});
await db.notebook.update({ where: { id: PROJECT }, data: { userId: "qa-link-note" } });
const documents = await db.notebookDocument.findMany({ where: { notebookId: PROJECT }, select: { documentId: true } });
const ids = documents.map((d) => d.documentId);
const made = await db.docLink.findFirst({ where: { fromDocumentId: { in: ids }, recommended: false, reason: { in: ["Machine learning, a quarter apart", "Machine learning in two quarters"] } } });
await db.docLink.update({ where: { id: made.id }, data: { reason: "Machine learning, a quarter apart" } });
// A link with a link title AI wrote and no title of the reader's.
const titled = await db.docLink.findFirst({ where: { fromDocumentId: { in: ids }, recommended: false, OR: [{ reason: "Capital spending, a year apart" }, { title: "Spending on data centers" }] } });
await db.docLink.update({ where: { id: titled.id }, data: { reason: null, title: "Spending on data centers" } });
const recommended = await db.docLink.findFirst({ where: { fromDocumentId: { in: ids }, toDocumentId: { in: ids }, recommended: true } });
await db.reply.deleteMany({ where: { docLinkId: { in: [made.id, titled.id] } } });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
await ctx.addCookies([
  { name: "dissect-session", value: "qa-link-note-session", url: BASE },
  { name: "dissect-account", value: "qa-link-note", url: BASE },
]);
const page = await ctx.newPage();
if (DARK) await page.addInitScript(() => localStorage.setItem("theme", "dark"));
page.on("pageerror", (e) => check(`page error: ${e.message}\n${e.stack}`, false));

const shot = async (name) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}${DARK ? "-dark" : ""}.png` });
};
const graph = async (documentId) => {
  await page.goto(`${BASE}/n/${PROJECT}?doc=${documentId}`, { waitUntil: "networkidle", timeout: 120_000 });
  // The graph stays open across page loads: press Graph only when it is closed.
  await page.locator('.react-flow__pane, [data-track="graph"]').first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(800);
  if (!(await page.locator(".react-flow__pane").count())) await page.locator('[data-track="graph"]').first().click();
  await page.locator(".react-flow__pane").waitFor();
  await page.locator(`[data-graph-node="${documentId}"]`).first().click();
  await page.locator("[data-link-panel]").waitFor();
};
/** Wait until the database answers true: a save takes a moment. */
const until = async (ask) => {
  for (let i = 0; i < 40; i++) {
    if (await ask()) return true;
    await page.waitForTimeout(250);
  }
  return false;
};
const reasonIs = (id, reason) => until(async () => (await db.docLink.findUnique({ where: { id } })).reason === reason);
const rowOf = (id) => page.locator(`[data-link-panel] [data-link-row="${id}"]`);

// 1. A link a reader made: the title is a field, no Description box.
await graph(made.fromDocumentId);
let row = rowOf(made.id);
check("closed row: the title shows", (await row.innerText()).includes("Machine learning, a quarter apart"));
await shot("1-closed");
await row.locator('[data-track="graph-link-expand"]').click();
let field = row.locator("[data-link-title]");
check("open row: one title field", (await field.count()) === 1);
check("open row: the field holds the title", (await field.inputValue()) === "Machine learning, a quarter apart");
check("open row: no Description box", (await row.locator('[placeholder="Description"]').count()) === 0);
check("open row: two ends", (await row.locator("[data-link-end]").count()) === 2);
check("open row: the title shows once", (await row.innerText()).split("Machine learning, a quarter apart").length === 1, await row.innerText());
await shot("2-open");
await field.fill("Machine learning in two quarters");
await field.press("Enter");
check("the typed title is saved", await reasonIs(made.id, "Machine learning in two quarters"));
await page.waitForTimeout(800);
check("the field keeps the typed title", (await rowOf(made.id).locator("[data-link-title]").inputValue()) === "Machine learning in two quarters");

// 2. A reply under the link.
row = rowOf(made.id);
await row.locator('[data-track="reply"]').click();
await row.locator("[data-reply-thread] textarea").fill("Compare the capital spending too.");
await row.locator('[data-track="reply-send"]').click();
check("the reply is stored on the link", await until(async () => (await db.reply.count({ where: { docLinkId: made.id } })) === 1));
await row.locator("[data-reply-thread] p", { hasText: "Compare the capital spending too." }).waitFor({ timeout: 15_000 });
check("the reply shows under the link", true);
await shot("3-reply");
// The chevron closes the row; the closed row shows the new title.
await row.locator('[data-track="graph-link-expand"]').click();
check("closed again: the new title shows", (await rowOf(made.id).innerText()).includes("Machine learning in two quarters"));
check("closed again: no field", (await rowOf(made.id).locator("[data-link-title]").count()) === 0);

// 3. A link title AI wrote: shown in the field, saved only when changed.
await graph(titled.fromDocumentId);
row = rowOf(titled.id);
await row.locator('[data-track="graph-link-expand"]').click();
field = row.locator("[data-link-title]");
check("AI's link title shows in the field", (await field.inputValue()) === "Spending on data centers");
await field.focus();
await field.press("Enter");
await page.waitForTimeout(1000);
check("an unchanged link title is not saved as the reader's", (await db.docLink.findUnique({ where: { id: titled.id } })).reason === null);
await field.fill("Where the capital goes");
await field.press("Enter");
await reasonIs(titled.id, "Where the capital goes");
const after = await db.docLink.findUnique({ where: { id: titled.id } });
check("a changed title is saved, AI's link title kept", after.reason === "Where the capital goes" && after.title === "Spending on data centers", after);

// 4. A recommended link: the title typed is a draft until Accept.
if (recommended) {
  await graph(recommended.fromDocumentId);
  row = rowOf(recommended.id);
  await row.locator('[data-track="graph-link-expand"]').click();
  field = row.locator("[data-link-title]");
  check("recommended: one title field", (await field.count()) === 1);
  await field.fill("A title typed before Accept");
  await page.waitForTimeout(400);
  check("recommended: nothing saved before Accept", (await db.docLink.findUnique({ where: { id: recommended.id } })).reason === recommended.reason);
  await shot("4-recommended");
  await row.locator('[data-track="link-accept"]').click();
  await page.waitForFunction(
    (id) => document.querySelector(`[data-link-panel] [data-link-row="${id}"]`)?.closest("section")?.querySelector('[data-link-list="links"]'),
    recommended.id,
    { timeout: 30_000 },
  );
  await reasonIs(recommended.id, "A title typed before Accept");
  const accepted = await db.docLink.findUnique({ where: { id: recommended.id } });
  check("recommended: Accept saves the typed title", accepted.reason === "A title typed before Accept" && !accepted.recommended, accepted.reason);
}

await browser.close();
await db.$disconnect();
console.log(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
