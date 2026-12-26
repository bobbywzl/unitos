// A link a reader made and an AI link draw in their own colors (SPEC.md §13),
// in a real browser: the graph draws a slate curve, a clay curve, and a
// dotted curve for a pair that holds the three, the key names them, a row of
// the links panel carries the dot of its link, and Accept makes a
// recommended link an AI link.
//   node scripts/qa/ui-link-colors.mjs <notebookId> <outDir>
// The project is a fresh scripts/qa/seed-graph.mjs's. The app runs on :3311.
import { chromium } from "playwright-core";
const [NB, OUT] = process.argv.slice(2);
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
let failed = 0;
const check = (n, ok, d = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`); if (!ok) failed++; };
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
for (const theme of ["light", "dark"]) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript((t) => localStorage.setItem("theme", t), theme);
  const page = await context.newPage();
  await page.goto(`${BASE}/n/${NB}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.locator('[data-track="graph"]').first().click();
  await page.locator(".react-flow__node").first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  const suffix = theme === "dark" ? "-dark" : "";
  const kinds = () =>
    page.locator("[data-graph-edge]").evaluateAll((els) =>
      els.map((e) => ({
        id: e.getAttribute("data-graph-edge"),
        kind: e.getAttribute("data-graph-edge-kind"),
        stroke: getComputedStyle(e.querySelector("path")).stroke,
        dotted: getComputedStyle(e.querySelector("path")).strokeDasharray !== "none",
      })),
    );
  const drawn = await kinds();
  const of = (kind) => drawn.filter((e) => e.kind === kind);
  check(`${theme}: the three kinds of curve draw`, of("link").length > 0 && of("ai").length > 0 && of("recommended").length > 0,
    `${of("link").length} / ${of("ai").length} / ${of("recommended").length}`);
  const pair = (id) => id.replace(/\|(ai|r)$/, "");
  const three = of("link").find((e) => of("ai").some((a) => pair(a.id) === e.id) && of("recommended").some((r) => pair(r.id) === e.id));
  // The light pass accepts the pair's one recommended link.
  if (theme === "light") check("one pair draws the three curves", Boolean(three));
  const both = three ?? of("link").find((e) => of("ai").some((a) => pair(a.id) === e.id));
  const strokes = (kind) => new Set(of(kind).map((e) => e.stroke));
  check(`${theme}: no slate curve has a clay curve's color`, [...strokes("link")].every((s) => !strokes("ai").has(s) && !strokes("recommended").has(s)));
  check(`${theme}: only the recommended curves are dotted`, of("recommended").every((e) => e.dotted) && [...of("link"), ...of("ai")].every((e) => !e.dotted));
  const key = (await page.locator("[data-graph-key]").textContent()) ?? "";
  check(`${theme}: the key names the three`, /Link.*AI link.*Recommended link/.test(key), key);
  await page.screenshot({ path: `${OUT}/1-graph${suffix}.png` });

  // The pair with the three curves: its rows carry the dot of their link.
  const panel = page.locator("[data-link-panel]");
  await page.locator(`[data-graph-edge="${both.id}"] .react-flow__edge-interaction`).click({ force: true });
  await panel.waitFor({ timeout: 10000 });
  await page.waitForTimeout(600);
  const dots = () => panel.locator("[data-link-made]").evaluateAll((els) => els.map((e) => [e.getAttribute("data-link-made"), getComputedStyle(e).backgroundColor]));
  const before = await dots();
  const made = (list, who) => list.filter(([w]) => w === who);
  check(`${theme}: rows of links a reader made and of AI links`, made(before, "reader").length > 0 && made(before, "ai").length > 0,
    `${made(before, "reader").length} / ${made(before, "ai").length}`);
  check(`${theme}: the two dots differ in color`, made(before, "reader")[0]?.[1] !== made(before, "ai")[0]?.[1]);
  if (theme === "light") check(`a recommended row carries no dot`, (await panel.locator('section:has([data-link-list="recommended"]) [data-link-made]').count()) === 0);
  await page.screenshot({ path: `${OUT}/2-links-panel${suffix}.png` });
  if (theme === "dark") { await context.close(); continue; }

  // Accept: the recommended link becomes an AI link.
  const rec = panel.locator('section:has([data-link-list="recommended"]) [data-link-row]').first();
  const id = await rec.getAttribute("data-link-row");
  await rec.locator("button").first().click();
  await rec.getByRole("button", { name: "Accept", exact: true }).click();
  await page.waitForFunction((i) => document.querySelector(`[data-link-row="${i}"] [data-link-made="ai"]`), id, { timeout: 30000 });
  check("an accepted link is an AI link", true);
  await page.waitForTimeout(600);
  const after = await kinds();
  check("the pair's dotted curve is gone, the clay curve stays", !after.some((e) => e.id === `${three.id}|r`) && after.some((e) => e.id === `${three.id}|ai`));
  await page.screenshot({ path: `${OUT}/3-accepted.png` });
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
