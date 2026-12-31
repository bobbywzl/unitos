// Link search in the graph (SPEC.md §22), in a real browser: the field in
// the head lists the links that hold the words typed, never a document's
// text; a row opens the link in the links panel.
//
//   node scripts/qa/ui-graph-link-search.mjs <notebookId> <documentId> [outDir]
//
// The project is scripts/qa/seed-graph.mjs's. QA_BASE names the app.
import { chromium } from "playwright-core";

const [NB, DOC, OUT = "scripts/qa/out"] = process.argv.slice(2);
if (!NB || !DOC) {
  console.error("usage: node scripts/qa/ui-graph-link-search.mjs <notebookId> <documentId> [outDir]");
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
await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 180_000 });
await page.locator('[data-track="graph"]').first().click();
const field = page.locator("input[data-link-search]");
await field.waitFor({ timeout: 60_000 });
const list = page.locator("[data-link-search-list]");
const rows = list.locator("[data-link-search-row]");
let asked = 0;
page.on("request", (r) => {
  if (/\/search\?q=/.test(r.url())) asked++;
});

check("the field reads Search links", (await field.getAttribute("placeholder")) === "Search links");
await page.waitForTimeout(800);
await shot("1-field");

await field.click();
check("no list before a word is typed", (await list.count()) === 0);
await field.pressSequentially("capital spending");
await list.waitFor();
const texts = await rows.allInnerTexts();
check("the links that hold the words are listed, a description and a quote", texts.length === 12 && texts.some((x) => /a year apart/.test(x)) && texts.some((x) => /largest part/.test(x)), String(texts.length));
const firstRecommended = texts.findIndex((x) => /Recommended/.test(x));
check("the links stand before the recommended links", firstRecommended === 4 && texts.slice(4).every((x) => /Recommended/.test(x)), String(firstRecommended));
check("the matched words are bold", (await rows.first().locator("b").allInnerTexts()).join(" ").toLowerCase() === "capital spending");
check("the list says how many", /^12 links/i.test(await list.locator("p").first().innerText()));
await shot("2-matches");

// A document's text that no link quotes is not a match.
await field.fill("");
await field.pressSequentially("zzqq");
check("no match reads No matches", /No matches/i.test(await list.innerText()) && (await rows.count()) === 0);
await page.waitForTimeout(500);
check("no route is asked", asked === 0, String(asked));
await shot("3-none");

// A quote matches.
await field.fill("");
await field.pressSequentially("block 6");
await list.waitFor();
const many = await rows.count();
check("every match is listed, with no cap", many >= 4, String(many));

// The arrow keys choose a row, Enter opens it in the links panel.
await field.fill("");
await field.pressSequentially("other bets");
await list.waitFor();
await field.press("ArrowDown");
check("the arrow keys choose a row", (await rows.nth(1).getAttribute("aria-selected")) === "true");
const chosenText = (await rows.nth(1).innerText()).split("\n")[0];
await field.press("Enter");
const panel = page.locator("aside").filter({ has: page.locator("[data-link-row]") }).first();
await panel.waitFor({ timeout: 15_000 });
const openRow = panel.locator("[data-link-row]").filter({ has: page.locator('[aria-expanded="true"]') });
check("Enter opens the link in the links panel", (await openRow.innerText()).includes(chosenText.slice(0, 30)), chosenText);
check("the link is open", (await panel.locator('[data-link-row] [aria-expanded="true"]').count()) === 1);
check("the list closes", (await list.count()) === 0);
check("the words stay in the field", (await field.inputValue()) === "other bets");
await page.waitForTimeout(600);
await shot("4-opened");

// A click on a row opens it; ✕ clears the field.
await field.click();
await list.waitFor();
await field.fill("traffic");
await rows.first().click();
await page.waitForTimeout(500);
check("a click opens the link", /traffic/i.test(await page.locator("[data-link-row]").filter({ has: page.locator('[aria-expanded="true"]') }).first().innerText()));
await field.click();
await page.locator('[data-track="graph-link-search-clear"]').click();
check("✕ clears the field", (await field.inputValue()) === "" && (await list.count()) === 0);

await browser.close();
process.exit(failed ? 1 : 0);
