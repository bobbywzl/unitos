// The graph (SPEC.md §13) in a real browser: a click on a node keeps the
// graph, a double-click opens the document, and Arrange slides the nodes
// back to the grid.
//   node scripts/qa/ui-graph-open-arrange.mjs <notebookId> <documentId> <outDir>
// The project is scripts/qa/seed-graph.mjs's. The app runs on :3311.
import { chromium } from "playwright-core";
const [NB, DOC, OUT] = process.argv.slice(2);
const BASE="http://localhost:3311"; let failed=0;
const check=(n,ok,d="")=>{console.log(`${ok?"PASS":"FAIL"}  ${n}${d?`  (${d})`:""}`); if(!ok)failed++;};
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 180000 });
await page.locator('[data-track="graph"]').first().click();
await page.locator(".react-flow__node").first().waitFor({ timeout: 60000 });
await page.waitForTimeout(1200);
const nodes = page.locator(".react-flow__node");
const ids = await nodes.evaluateAll(els => els.map(e => e.getAttribute("data-id")));
const other = ids.find(i => i !== DOC);
// single click: panel opens, document stays
await page.locator(`.react-flow__node[data-id="${other}"]`).click();
await page.waitForTimeout(600);
check("one click keeps the graph open", await page.locator(".react-flow").isVisible() && page.url().includes(DOC));
await page.screenshot({ path: `${OUT}/1-one-click-links-panel.png` });
// a click on the empty canvas closes the links panel
const dim = () => page.locator(".react-flow__node [style*='opacity: 0.3']").count();
const panelOpen = async () => (await dim()) > 0;
check("the links panel is open", await panelOpen());
const pane = await page.locator(".react-flow__pane").boundingBox();
// A drag of the canvas keeps the panel.
await page.mouse.move(pane.x + 8, pane.y + 8); await page.mouse.down(); await page.mouse.move(pane.x + 60, pane.y + 40, { steps: 6 }); await page.mouse.up();
await page.waitForTimeout(300);
check("a drag of the canvas keeps the links panel", await panelOpen());
await page.mouse.click(pane.x + 8, pane.y + 8);
await page.waitForTimeout(500);
check("a click on the empty canvas closes the links panel", !(await panelOpen()));
check("no node is dimmed", (await dim()) === 0, `${await dim()} dimmed`);
await page.screenshot({ path: `${OUT}/1b-empty-click-full-view.png` });
// drag a node, Arrange shows
const pos = async () => Object.fromEntries(await nodes.evaluateAll(els => els.map(e => { const r=e.getBoundingClientRect(); return [e.getAttribute("data-id"), [Math.round(r.x), Math.round(r.y)]]; })));
const before = await pos();
for (const id of ids.slice(0,3)) {
  const b = await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox();
  await page.mouse.move(b.x+20,b.y+60); await page.mouse.down(); await page.mouse.move(b.x+220,b.y+260,{steps:8}); await page.mouse.up();
  await page.waitForTimeout(150);
}
const arrange = page.locator('[data-track="graph-arrange"]');
check("Arrange shows after a drag", await arrange.isVisible());
const moved = await pos();
await page.screenshot({ path: `${OUT}/2-moved.png` });
await arrange.click();
const samples=[];
for (let i=0;i<6;i++){ await page.waitForTimeout(90); samples.push((await pos())[ids[0]]); if(i===2) await page.screenshot({ path: `${OUT}/3-sliding-back.png` }); }
await page.waitForTimeout(900);
const after = await pos();
await page.screenshot({ path: `${OUT}/4-arranged.png` });
const distinct = new Set(samples.map(s=>s.join(","))).size;
check("the node passes through places in between", distinct >= 3, `${distinct} places: ${samples.map(s=>s.join(",")).join(" ")}`);
check("Arrange is gone after", !(await arrange.isVisible()));
const cols = new Set(Object.values(after).map(p=>p[0])).size, rows = new Set(Object.values(after).map(p=>p[1])).size;
check("nodes end on the grid", cols*rows >= ids.length && cols < ids.length, `${cols} columns, ${rows} rows, ${ids.length} nodes`);
await page.reload({ waitUntil: "networkidle" });
// double-click opens (the graph stays open across a page load)
if (!(await page.locator(".react-flow").isVisible())) await page.locator('[data-track="graph"]').first().click();
await page.locator(".react-flow__node").first().waitFor({ timeout: 60000 });
await page.waitForTimeout(1200);
await page.locator(`.react-flow__node[data-id="${other}"]`).dblclick();
await page.waitForURL(u => u.toString().includes(`doc=${other}`), { timeout: 30000 }).catch(()=>{});
await page.waitForTimeout(1500);
check("a double-click opens the document", page.url().includes(`doc=${other}`), page.url());
check("the graph closes", !(await page.locator(".react-flow").isVisible()));
await page.screenshot({ path: `${OUT}/5-double-click-opened.png` });
// shift double click does not open
await page.locator('[data-track="graph"]').first().click();
await page.locator(".react-flow__node").first().waitFor();
await page.waitForTimeout(1000);
await page.locator(`.react-flow__node[data-id="${DOC}"]`).dblclick({ modifiers: ["Shift"] });
await page.waitForTimeout(800);
check("a Shift double-click picks, opens nothing", await page.locator(".react-flow").isVisible() && page.url().includes(`doc=${other}`));
await browser.close(); process.exit(failed?1:0);
