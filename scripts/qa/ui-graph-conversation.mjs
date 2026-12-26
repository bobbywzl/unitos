// A conversation in progress in the graph's assistant box (SPEC.md §22), in a
// real browser against the stand-in model: within the hour after the reader
// last typed or sent, the conversation stands over the box and the words
// typed are a message, never a search; ✕ or the hour brings Search or ask back.
//
//   node scripts/qa/ui-graph-conversation.mjs <notebookId> <documentId> [outDir]
//
// The project is scripts/qa/seed-graph.mjs's. The app runs on :3311 with
// sign-in off and the stand-in model (scripts/qa/mock-kimi.mjs, with
// MOCK_KIMI_DELAY_MS=2500 so a run is seen in flight). QA_DARK=1: dark mode.
import { chromium } from "playwright-core";

const [NB, DOC, OUT = "scripts/qa/out"] = process.argv.slice(2);
if (!NB || !DOC) {
  console.error("usage: node scripts/qa/ui-graph-conversation.mjs <notebookId> <documentId> [outDir]");
  process.exit(2);
}
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
const DARK = Boolean(process.env.QA_DARK);
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
if (DARK) await context.addInitScript(() => localStorage.setItem("theme", "dark"));
const page = await context.newPage();
const shot = (name) => page.screenshot({ path: `${OUT}/${name}${DARK ? "-dark" : ""}.png` });
const region = page.locator('[role="region"][aria-label="Assistant"]');
const box = region.locator("form[data-assistant-box] textarea");
const panel = region.locator("[data-assistant-search]");
const mark = region.locator('[data-track="stitch-expand"]');
const STAMP = `unitos-assistant-box-active:${NB}`;
const conversationShown = () => region.locator('[data-track="stitch-collapse"]').count().then((n) => n === 1);
async function openGraph() {
  await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120_000 });
  // The graph a reload kept open needs no press.
  if (!(await box.count())) await page.locator('[data-track="graph"]').first().click();
  await box.waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1200);
}

await openGraph();
// A conversation an earlier run kept is cleared first.
if (await mark.locator("span").count()) {
  if (!(await conversationShown())) await mark.click();
  await region.locator('button[data-track="stitch-clear"]').click();
  // The Undo pill goes, so it is in no screenshot.
  await page.getByText("Conversation cleared").waitFor({ state: "detached", timeout: 30_000 });
}
await page.evaluate((k) => localStorage.removeItem(k), STAMP);

// No conversation: a search box.
check("with no conversation the box reads Search or ask", (await box.getAttribute("placeholder")) === "Search or ask");
await box.fill("mobile search");
await panel.waitFor({ timeout: 10_000 });
check("with no conversation, words typed are a search", (await panel.count()) === 1 && !(await conversationShown()));
await shot("1-search-box");

// Send: the conversation stands over the box while the answer is written.
await box.fill("capital spending");
await box.press("Enter");
await page.waitForTimeout(600);
await box.fill("mobile search");
await page.waitForTimeout(700);
check("while the answer is written, the conversation stays and no search panel opens", (await conversationShown()) && (await panel.count()) === 0 && /capital spending/.test(await region.innerText()));
await shot("2-typing-while-it-writes");
await box.fill("");
await region.getByText("Mock point two").first().waitFor({ timeout: 60_000 });
await page.waitForTimeout(500);

// Mid-conversation: a reply box under the conversation.
check("in a conversation the box reads Ask a follow-up", (await box.getAttribute("placeholder")) === "Ask a follow-up");
await shot("3-conversation-over-the-box");
await box.fill("mobile search");
await page.waitForTimeout(900);
check("in a conversation, words typed are not a search", (await panel.count()) === 0 && (await conversationShown()));
await shot("4-typing-a-follow-up");
await box.press("Enter");
await page.waitForTimeout(600);
check("the follow-up joins the conversation", /mobile search/.test(await region.locator("p.ml-auto").last().innerText()));
await region.getByText("Mock point two").nth(1).waitFor({ timeout: 60_000 });

// A reload and a closed graph keep it.
await openGraph();
check("after a reload the conversation stands with no press", (await conversationShown()) && (await box.getAttribute("placeholder")) === "Ask a follow-up");

// ✕: the search box again; the mark opens the conversation again.
await region.locator('[data-track="stitch-collapse"]').click();
check("✕ folds the conversation and the box reads Search or ask", !(await conversationShown()) && (await box.getAttribute("placeholder")) === "Search or ask");
await box.fill("mobile search");
await panel.waitFor({ timeout: 10_000 });
check("after ✕, words typed are a search and start no conversation", (await panel.count()) === 1 && !(await conversationShown()));
await box.fill("");
check("the turns are kept: the mark shows their count", (await mark.locator("span").innerText()) === "4");
await mark.click();
check("the mark opens the conversation again", (await conversationShown()) && (await box.getAttribute("placeholder")) === "Ask a follow-up");

// The hour: a stamp over an hour old is a search box on open.
await page.evaluate((k) => localStorage.setItem(k, String(Date.now() - 61 * 60 * 1000)), STAMP);
await openGraph();
check("an hour after the last words, the box opens as Search or ask", !(await conversationShown()) && (await box.getAttribute("placeholder")) === "Search or ask");
check("the hour removed no turn", (await mark.locator("span").innerText()) === "4");
await shot("5-after-an-hour");

// The hour runs out while the graph is open.
await page.clock.install();
await mark.click();
check("opened again by the mark", await conversationShown());
await page.clock.fastForward("59:00");
await page.waitForTimeout(300);
check("59 minutes on, the conversation still stands", await conversationShown());
await page.clock.fastForward("02:00");
await page.waitForTimeout(500);
check("past the hour, the open graph's box turns back to Search or ask", !(await conversationShown()) && (await box.getAttribute("placeholder")) === "Search or ask");

await browser.close();
console.log(failed === 0 ? "\nAll checks pass." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
