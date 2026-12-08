// UI verification for a conversation per document (SPEC.md §7): the
// assistant panel shows the conversation of the open document, in the reader
// and in the page editor, after a document switch and after a reload, and a
// document's Conversations lists its own.
//
// Usage: NB=<notebook> A=<article> B=<article> BLANK=<blank document>
//   CHROME=<chromium> node scripts/qa/ui-chat-per-document.mjs
// Expects scripts/qa/mock-kimi.mjs with MOCK_ANSWERS that answer "Answer for
// alpha." to ALPHA, "Answer for beta." to BETA, "Answer for delta." to DELTA,
// the server on :3111, and no sidebar conversation in the project yet.
// A, B, BLANK carry the titles "Bought or Earned", "TikTok", "My blank page".
// Screenshots land in SHOT_DIR.
import { chromium } from "playwright-core";

const { NB, A, B, BLANK } = process.env;
const SHOT = process.env.SHOT_DIR ?? ".";
const base = `http://localhost:${process.env.PORT ?? "3111"}`;
const results = [];
const check = (n, ok, d = "") => { results.push(`${ok ? "PASS" : "FAIL"} ${n}${d ? " — " + d : ""}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
const open = async (doc) => { await page.goto(`${base}/n/${NB}?doc=${doc}`, { waitUntil: "networkidle" }); await page.waitForTimeout(1500); await tray(); };
const box = () => page.locator('textarea[placeholder^="Ask"]').first();
// The panel opens on the conversations list: go on to the document's newest
// conversation, or to a new one when it has none.
const onList = async () => !(await page.locator('[data-track="assistant-conversations"]').count()) && (await page.locator('[data-track="assistant-new-conversation"]').count()) > 0;
const tray = async () => {
  if (!(await box().count()) && !(await onList())) { await page.locator('[data-track="assistant"]').first().click(); await page.waitForTimeout(1500); }
  if (!(await onList())) return;
  const rows = page.locator('[data-track="assistant-conversation-open"]');
  await ((await rows.count()) ? rows.first() : page.locator('[data-track="assistant-new-conversation"]')).click();
  await page.waitForTimeout(1000);
};
async function ask(words, answer) {
  const b = box(); await b.click(); await b.fill(words); await page.keyboard.press("Enter");
  await page.getByText(answer, { exact: false }).first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
}
const has = async (text) => (await page.getByText(text, { exact: false }).count()) > 0;
// switch by the document list link (client navigation), else goto
async function switchTo(doc) {
  await page.locator('[data-track="document-list"]').first().click();
  await page.waitForTimeout(800);
  const titles = { [A]: "Bought or Earned", [B]: "TikTok", [BLANK]: "My blank page" };
  await page.locator('[data-track="document-open"]').filter({ hasText: titles[doc] }).first().click();
  await page.waitForURL(new RegExp(`doc=${doc}`)); await page.waitForTimeout(3000); await tray(); return "click";
}
try {
  await open(A);
  await ask("ALPHA question about this page", "Answer for alpha.");
  await page.screenshot({ path: `${SHOT}/1-document-a-conversation.png` });
  const how = await switchTo(B);
  check(`doc B opens with an empty thread (${how})`, !(await has("Answer for alpha.")) && !(await has("ALPHA question")));
  await page.screenshot({ path: `${SHOT}/2-document-b-empty.png` });
  await ask("BETA question about this page", "Answer for beta.");
  check("doc B holds its own conversation only", !(await has("Answer for alpha.")));
  await page.screenshot({ path: `${SHOT}/3-document-b-conversation.png` });
  await switchTo(A);
  check("back on doc A: A's conversation", (await has("Answer for alpha.")) && !(await has("Answer for beta.")));
  await open(B);
  check("after reload on doc B: B's conversation", (await has("Answer for beta.")) && !(await has("Answer for alpha.")));
  await open(A);
  check("after reload on doc A: A's conversation", (await has("Answer for alpha.")) && !(await has("Answer for beta.")));
  await ask("GAMMA follow up", "GAMMA follow up");
  // the page editor (blank document)
  await open(BLANK);
  check("blank document (page editor) opens with an empty thread", !(await has("Answer for alpha.")) && !(await has("Answer for beta.")));
  await page.screenshot({ path: `${SHOT}/4-page-editor-empty.png` });
  await ask("DELTA question about this page", "Answer for delta.");
  await switchTo(A);
  check("page editor to doc A by the document list: A only", (await has("GAMMA follow up")) && !(await has("DELTA question")));
  await switchTo(BLANK);
  check("back to the blank document: its conversation only", (await has("DELTA question")) && !(await has("ALPHA question")));
  await page.screenshot({ path: `${SHOT}/5-page-editor-conversation.png` });
  await open(A);
  check("doc A after the blank document: A's turns only", (await has("GAMMA follow up")) && !(await has("DELTA question")));
  // the list on doc B
  await open(B);
  await page.locator('[data-track="assistant-conversations"]').click();
  await page.waitForTimeout(1500);
  const rows = await page.locator('[data-track="assistant-conversation-open"]').allInnerTexts();
  check("doc B's Conversations lists B's alone", rows.length === 1 && /BETA/.test(rows[0]), JSON.stringify(rows));
  await page.screenshot({ path: `${SHOT}/6-document-b-conversations.png` });
} catch (e) { results.push(`CRASH ${String(e).split("\n").slice(0,3).join(" ")}`); await page.screenshot({ path: `${SHOT}/chat-per-document-crash.png` }).catch(() => {}); }
check("no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL") || r.startsWith("CRASH")) ? 1 : 0);
