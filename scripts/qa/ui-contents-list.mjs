// Browser check of the Contents list edits in the block reader (SPEC.md §26): X, Undo, Part, a new title by double-click.
// The document is the first one scripts/qa/seed.mjs prints.
//   QA_NOTEBOOK=<project id> node scripts/qa/ui-contents-list.mjs <document id>
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const NB=process.env.QA_NOTEBOOK, DOC=process.argv[2], out="/tmp";
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
p.on("pageerror", e => console.log("PAGEERROR", e.message));
await p.goto(`http://localhost:3111/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120000 }).catch(e=>console.log("goto", e.message));
await p.waitForTimeout(2500);
// Full reading (SPEC.md §6) keeps the Contents button away: the pointer at the window's top edge brings it.
const open = async () => { if (!(await p.locator("nav[data-contents]").count())) { await p.mouse.move(700, 4); await p.waitForTimeout(600); await p.click("button[data-contents]"); await p.waitForTimeout(1200); } };
const rows = async () => (await p.locator("nav[data-contents] li").allTextContents()).join(" | ");
await open(); console.log("rows:", await rows());
const row = p.locator("nav[data-contents] li", { hasText: "The monetization gap" });
await row.hover(); await p.waitForTimeout(300);
await p.screenshot({ path: `${out}/b1-list-hover.png` });
await row.locator('[data-track="contents-part-remove"]').click(); await p.waitForTimeout(1500);
console.log("after remove:", await rows());
await p.screenshot({ path: `${out}/b2-removed.png` });
await p.click('[data-track="contents-part-undo"]'); await p.waitForTimeout(1500);
console.log("after undo:", await rows());
await p.click('[data-track="contents-part-add"]'); await p.waitForTimeout(500);
console.log("list open while picking:", await p.locator("nav[data-contents]").count());
const para = p.locator("[data-block-id]", { hasText: "Why this matters" }).last();
await para.hover(); await p.waitForTimeout(300);
await p.screenshot({ path: `${out}/b3-pick.png` });
await para.click(); await p.waitForTimeout(1800);
await p.screenshot({ path: `${out}/b4-naming.png` });
console.log("field:", await p.locator("[data-contents-title]").inputValue().catch(()=>"NONE"));
await p.keyboard.type("Why it matters"); await p.keyboard.press("Enter"); await p.waitForTimeout(1500);
console.log("after add:", await rows());
await p.screenshot({ path: `${out}/b5-added.png` });
// rename by double click
await p.locator("nav[data-contents] li a", { hasText: "Why it matters" }).dblclick(); await p.waitForTimeout(500);
console.log("still open after dblclick:", await p.locator("nav[data-contents]").count(), "field:", await p.locator("[data-contents-title]").count());
await p.keyboard.type("Auction"); await p.keyboard.press("Enter"); await p.waitForTimeout(1200);
console.log("after rename:", await rows());
// escape cancels pick
await p.click('[data-track="contents-part-add"]'); await p.waitForTimeout(300); await p.keyboard.press("Escape"); await p.waitForTimeout(300);
console.log("pick attr after esc:", await p.evaluate(() => "contentsPick" in document.body.dataset));
await p.reload({ waitUntil: "networkidle" }); await p.waitForTimeout(2500);
await open(); await p.waitForTimeout(800); console.log("after reload:", await rows());
await p.locator("nav[data-contents] li a", { hasText: "Auction" }).click(); await p.waitForTimeout(1000);
await p.screenshot({ path: `${out}/b6-jump.png` });
await open(); await p.screenshot({ path: `${out}/b7-current.png` });
await b.close();
