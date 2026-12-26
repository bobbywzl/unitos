// Ask or Task in the assistant's box in the graph (SPEC.md §22), in a real
// browser against the stand-in model: the search panel's first row and the
// Send button read the intent of the words while they are typed, and
// nothing is sent to the assistant.
//
//   node scripts/qa/ui-ask-or-task.mjs <notebookId> <documentId> [outDir]
//
// The project is scripts/qa/seed-graph.mjs's. The app runs on :3311 with
// sign-in off and the stand-in model (scripts/qa/mock-kimi.mjs), which
// says Task for words to tidy, link, write, or remove.
import { chromium } from "playwright-core";

const [NB, DOC, OUT = "scripts/qa/out"] = process.argv.slice(2);
if (!NB || !DOC) {
  console.error("usage: node scripts/qa/ui-ask-or-task.mjs <notebookId> <documentId> [outDir]");
  process.exit(2);
}
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120_000 });
await page.locator('[data-track="graph"]').first().click();
const region = page.locator('[role="region"][aria-label="Assistant"]');
const box = region.locator("form[data-assistant-box] textarea");
await box.waitFor({ timeout: 60_000 });
const send = region.locator('[data-track="stitch-send"]');
const row = region.locator('[data-search-row="0"]');
let sent = 0;
let read = 0;
page.on("request", (r) => {
  if (r.method() !== "POST") return;
  if (r.url().endsWith(`/api/notebooks/${NB}/stitch`)) sent++;
  if (r.url().endsWith(`/api/notebooks/${NB}/intent`)) read++;
});
const intentIs = (want) => page.waitForFunction((w) => document.querySelector('[data-track="stitch-send"]')?.getAttribute("data-intent") === w, want, { timeout: 8_000 }).then(() => true, () => false);

check("an empty box reads Send", (await send.innerText()).trim() === "Send");
const width = (await send.boundingBox()).width;

// A question: Ask, by the rules, at the first key.
await box.click();
await box.pressSequentially("What did they say", { delay: 20 });
check("a question reads Ask on the button", (await send.innerText()).trim() === "Ask");
check("a question reads Ask on the panel's first row", /^Ask\s+What did they say/.test(await row.innerText()), await row.innerText());
await page.waitForTimeout(900);
await shot("1-ask");

// A command to link: Task, by the rules, before the model answers.
await box.fill("");
await box.pressSequentially("Link the search", { delay: 20 });
check("a command to link reads Task at once", (await send.innerText()).trim() === "Task" && /^Task\s+Link the search/.test(await row.innerText()), await row.innerText());
check("the button keeps its width", Math.abs((await send.boundingBox()).width - width) < 1, `${width} -> ${(await send.boundingBox()).width}`);
await page.waitForTimeout(900);
await shot("2-task");

// Words the rules do not know: Ask first, then the model's Task.
await box.fill("");
read = 0;
await box.pressSequentially("tidy the graph", { delay: 20 });
check("words the rules do not know read Ask first", (await send.getAttribute("data-intent")) === "ask");
check("the model's reading lands after the pause", await intentIs("task"));
check("the first row follows", (await row.getAttribute("data-intent")) === "task");
check("the model was asked once, after the typing paused", read === 1, String(read));
await shot("3-task-by-model");

// The same words again are not asked again.
await box.fill("");
await box.fill("tidy the graph");
await page.waitForTimeout(900);
check("the same words are not asked twice", read === 1 && (await send.getAttribute("data-intent")) === "task", String(read));

// A long command has no search panel: the button still reads the intent.
await box.fill("Write one page that combines what the documents say about capital spending and cloud");
check("a long command reads Task on the button with no panel", (await send.innerText()).trim() === "Task" && (await region.locator("[data-assistant-search]").count()) === 0);
await page.waitForTimeout(900);
await shot("4-long-task");
await box.fill("How does capital spending in the first document compare with the second one over the years?");
check("a long question reads Ask", (await send.innerText()).trim() === "Ask");

check("nothing was sent to the assistant", sent === 0);
await box.fill("");
check("the emptied box reads Send again", (await send.innerText()).trim() === "Send");

await browser.close();
console.log(failed === 0 ? "\nAll checks pass." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
