// Browser check of the contents panel edits in the page editor (SPEC.md §26): X, Undo, Part, a new title.
// The document is an import of the Markdown fixture this branch was tested with (headings Ad systems, Query volume; a paragraph on Russia).
//   QA_NOTEBOOK=<project id> node scripts/qa/ui-contents-panel.mjs <document id> [out dir]
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const NB=process.env.QA_NOTEBOOK, DOC=process.argv[2], out=process.argv[3]||"/tmp";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
p.on("pageerror", e => console.log("PAGEERROR", e.message));
p.on("console", m => { if (m.type()==="error") console.log("console:", m.text().slice(0,200)); });
// Full reading (SPEC.md §6) keeps the bars away: the pointer at the window's
// top edge brings them, and a wide page has the panel's button in the toolbar.
const openPanel = async () => {
  await p.mouse.move(700, 4);
  await p.waitForTimeout(600);
  await p.locator('.docs-outline-open, [data-track$="outline-open"]').first().click();
};
await p.goto(`http://localhost:3111/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120000 }).catch(e=>console.log("goto", e.message));
await p.waitForTimeout(2500);
if (!(await p.locator(".docs-outline").count())) await openPanel();
await p.waitForTimeout(1500);
const rows = async () => (await p.locator(".docs-outline-row").allTextContents()).join(" | ");
console.log("rows:", await rows());
await p.screenshot({ path: `${out}/1-panel.png` });
// hover a row, X shows
const row = p.locator(".docs-outline-row", { hasText: "Ad systems" });
await row.hover(); await p.waitForTimeout(300);
await p.screenshot({ path: `${out}/2-hover-x.png` });
await row.locator(".docs-outline-remove").click(); await p.waitForTimeout(1500);
console.log("after remove:", await rows());
console.log("heading still in text:", await p.locator("[data-docs-body] h3, .ProseMirror h3").allTextContents());
await p.screenshot({ path: `${out}/3-removed-undo.png` });
await p.click(".docs-outline-undo button"); await p.waitForTimeout(1500);
console.log("after undo:", await rows());
// remove again, reload: stays removed
await p.locator(".docs-outline-row", { hasText: "Query volume" }).hover();
await p.locator(".docs-outline-row", { hasText: "Query volume" }).locator(".docs-outline-remove").click(); await p.waitForTimeout(1200);
// add a part
await p.click('[data-track="contents-part-add"]'); await p.waitForTimeout(400);
const para = p.locator(".ProseMirror p", { hasText: "A third experiment came from Russia" });
await para.scrollIntoViewIfNeeded(); await para.hover(); await p.waitForTimeout(300);
await p.screenshot({ path: `${out}/4-pick.png` });
await para.click(); await p.waitForTimeout(1500);
await p.screenshot({ path: `${out}/5-added-naming.png` });
console.log("field:", await p.locator("[data-contents-title]").inputValue().catch(()=>"NONE"));
await p.keyboard.type("Russia"); await p.keyboard.press("Enter"); await p.waitForTimeout(1500);
console.log("after add:", await rows());
await p.screenshot({ path: `${out}/6-added.png` });
await p.reload({ waitUntil: "networkidle" }); await p.waitForTimeout(3000);
if (!(await p.locator(".docs-outline").count())) await openPanel();
await p.waitForTimeout(1500);
console.log("after reload:", await rows());
// jump to the part
await p.locator(".docs-outline-row", { hasText: "Russia" }).locator(".docs-outline-item").click(); await p.waitForTimeout(800);
await p.screenshot({ path: `${out}/7-jump.png` });
await b.close();
