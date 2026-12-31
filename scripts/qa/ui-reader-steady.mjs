// The reader's words move once, one way, when the notes tray opens or folds
// and when a note floats or goes back to the tray (SPEC.md §6). The walk
// reads, after each frame's paint, where a paragraph of the open document
// stands, and fails a step whose paragraph changes direction, or — in the
// page editor — is drawn at more than one place on the way, or moves up or
// down while its width stays.
//
// Usage: NB=<project> DOCS=<id,id,...> node scripts/qa/ui-reader-steady.mjs <outDir>
// Env: QA_BASE (default http://localhost:3111), WIDTHS (default 1600,1280,1100),
// TRAY (the tray's width, default 500). The project needs an accepted note.
// DOCS: a pageless document, a document in pages, and an article, each
// long enough to scroll.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const [OUT = "."] = process.argv.slice(2);
const { NB, DOCS = "" } = process.env;
const BASE = process.env.QA_BASE ?? "http://localhost:3111";
const WIDTHS = (process.env.WIDTHS ?? "1600,1280,1100").split(",").map(Number);
const TRAY = process.env.TRAY ?? "500";
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium" });

for (const doc of DOCS.split(",").filter(Boolean)) {
  for (const width of WIDTHS) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.addInitScript((tray) => {
      try {
        localStorage.setItem("unitos-notes-scope", "project");
        localStorage.setItem("unitos-tray-width", tray);
      } catch {}
    }, TRAY);
    await page.goto(`${BASE}/n/${NB}?doc=${doc}`, { waitUntil: "networkidle" });
    const PARA = ".docs-page p, article.reader-prose [data-block-id]";
    await page.waitForSelector(PARA);
    await page.waitForTimeout(2500);
    const kind = (await page.locator(".docs-page").count()) ? "page editor" : "article";
    const tag = `${kind} ${doc.slice(-4)} @${width}`;
    await page.evaluate((sel) => {
      const all = document.querySelectorAll(sel);
      const el = all[Math.min(30, Math.floor(all.length / 2))];
      el.scrollIntoView({ block: "center" });
      // The width the words wrap to: the page's, or the article column's.
      const column = el.closest("[data-docs-page], article") ?? el;
      window.__trace = [];
      window.__label = "";
      const round = (n) => Math.round(n * 10) / 10;
      // A press or a pointer move can run between the paint and the sample
      // (a browser runs input first): the layout then holds a change that no
      // frame has drawn, so that sample is left out.
      let undrawn = false;
      for (const type of ["pointerdown", "pointermove", "pointerup", "mousedown", "mouseup", "click"]) {
        window.addEventListener(type, () => { undrawn = true; }, true);
      }
      const sample = () => {
        if (undrawn) return requestAnimationFrame(() => { undrawn = false; channel.port2.postMessage(0); });
        const r = el.getBoundingClientRect();
        const tray = document.querySelector(".tray-column")?.getBoundingClientRect();
        window.__trace.push({ l: window.__label, x: round(r.left), w: round(column.getBoundingClientRect().width), y: Math.round(r.top), tray: tray ? Math.round(tray.width) : 0 });
        requestAnimationFrame(() => { undrawn = false; channel.port2.postMessage(0); });
      };
      // After the frame's paint: what the layout holds then is what was drawn.
      const channel = new MessageChannel();
      channel.port1.onmessage = sample;
      requestAnimationFrame(() => channel.port2.postMessage(0));
    }, PARA);
    await page.waitForTimeout(400);

    const rail = 'nav[data-nudge="rail"]';
    const steps = [];
    const step = async (name, act) => {
      await page.evaluate((l) => { window.__label = l; }, name);
      await act();
      await page.waitForTimeout(1300);
      await page.screenshot({ path: `${OUT}/${tag.replace(/[ @]+/g, "-")}-${name}.png` });
      steps.push(name);
    };
    const press = async (selector) => {
      // Full reading (SPEC.md §6): the rail of a folded tray is away until
      // the pointer is at the window's top edge.
      const away = await page.evaluate(() => (document.querySelector('nav[data-nudge="rail"]')?.getBoundingClientRect().left ?? 0) >= window.innerWidth);
      if (away && selector.startsWith(rail)) {
        await page.mouse.move(width / 3, 4);
        await page.waitForTimeout(500);
      }
      const b = await page.locator(selector).first().boundingBox();
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      // Off the rail, so the folded tray does not peek.
      await page.mouse.move(width / 3, 600);
    };
    const floating = page.locator("[data-floating-note]");
    const float = async () => {
      const b = await page.locator('aside[data-track-surface="tray"] [data-note-id]').first().boundingBox();
      const x = b.x + b.width / 2, y = b.y + 18;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 40, y + 4, { steps: 6 });
      await page.waitForTimeout(150);
      // Well left of the tray, at any window width.
      await page.mouse.move(width / 4, y + 60, { steps: 20 });
      await page.mouse.up();
    };
    try {
      await step("1-assistant-opens", () => press(`${rail} [data-track="assistant"]`));
      await step("2-tray-folds", () => press(`${rail} [data-track="collapse-tray"]`));
      await step("3-notes-open", () => press(`${rail} [data-track="notes"]`));
      await step("4-note-floats", float);
      check(`${tag}: the note floats`, (await floating.count()) === 1);
      await step("5-note-back-by-button", () => press('[data-floating-note] :is([data-track="note-close"], [data-track="note-dock"])'));
      check(`${tag}: the note is back in the tray`, (await floating.count()) === 0);
      await step("6-note-floats-again", float);
      await step("7-note-back-by-drop-on-rail", async () => {
        // The card's top edge, left of its Saved line: no control there.
        const g = await floating.first().boundingBox();
        const r = await page.locator(rail).boundingBox();
        await page.mouse.move(g.x + 100, g.y + 12);
        await page.mouse.down();
        await page.mouse.move(g.x + 140, g.y + 16, { steps: 5 });
        await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2, { steps: 15 });
        await page.mouse.up();
        await page.mouse.move(width / 3, 600);
      });
      check(`${tag}: the dropped note is back in the tray`, (await floating.count()) === 0);
      await step("8-assistant-tab", () => press(`${rail} [data-track="assistant"]`));
      await step("9-tray-folds", () => press(`${rail} [data-track="collapse-tray"]`));
    } catch (e) {
      results.push(`CRASH ${tag}: ${String(e).split("\n")[0]}`);
    }
    const trace = await page.evaluate(() => window.__trace);
    for (const name of steps) {
      const rows = trace.filter((r) => r.l === name);
      const places = [];
      for (const r of rows) {
        const key = `${r.x}/${r.w}`;
        if (places.at(-1) !== key) places.push(key);
      }
      let turns = 0;
      let dir = 0;
      for (let i = 1; i < rows.length; i++) {
        const d = Math.sign(rows[i].x - rows[i - 1].x);
        if (d && dir && d !== dir) turns++;
        if (d) dir = d;
      }
      const tops = new Set(rows.map((r) => r.y)).size;
      const path = places.length > 6 ? `${places.slice(0, 3).join(" → ")} → … → ${places.at(-1)} (${places.length} places)` : places.join(" → ");
      check(`${tag} ${name}: no change of direction`, turns === 0, `${turns} turns; left/width ${path}`);
      // The page editor's page has no slide of its own: one place, then the next.
      if (kind === "page editor") check(`${tag} ${name}: one move at the most`, places.length <= 2, path);
      const ys = [];
      for (const r of rows) if (ys.at(-1)?.y !== r.y) ys.push({ y: r.y, n: 1, toString() { return `${this.y} (${this.n} frames)`; } }); else ys.at(-1).n++;
      // In an article the words wrap around a floating note (SPEC.md §6), so
      // a note that floats or goes back moves them down or up by design.
      // Words that wrap to a new width, and a page that zooms to fit, change
      // height: up and down is checked where the width stays.
      // The step's first frame can hold the new width already: the frame
      // before the step is read too.
      const before = trace[trace.indexOf(rows[0]) - 1];
      const sameWidth = new Set([...(before ? [before] : []), ...rows].map((r) => r.w)).size === 1;
      if (sameWidth && (kind === "page editor" || !name.includes("note"))) check(`${tag} ${name}: no move up or down`, tops === 1, `top ${ys.slice(0, 8).join(" → ")}`);
    }
    check(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 2).join(" | "));
    await page.close();
  }
}
console.log(results.join("\n"));
const failed = results.filter((r) => !r.startsWith("PASS")).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
await browser.close();
process.exit(failed ? 1 : 0);
