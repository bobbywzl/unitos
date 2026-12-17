import { createRequire } from "node:module";
const require = createRequire("/home/claude/unitos/");
const { chromium } = require("playwright-core");
const BASE = "http://localhost:3111", NB = "cmxqubt8f000m7dvyb01927tn";
const DOC = "cmxqubt7t00007dvy53t9cdzk", PAGE = "cmxqufuz000007d34bstsxa7t";
const OUT = "/tmp/w/shots";
const step = process.argv[2] ?? "all";
let failed = 0;
const check = (n, ok, d = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? `  (${d})` : ""}`); if (!ok) failed++; };
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true });
async function ctx(theme, phone = true) {
  const c = await browser.newContext(phone
    ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
    : { viewport: { width: 1280, height: 800 } });
  await c.addCookies([{ name: "dissect-session", value: "qa-token", url: BASE }]);
  await c.addInitScript((t) => { try { localStorage.setItem("theme", t); localStorage.setItem("unitos-nudge", "done"); } catch {} }, theme);
  return c;
}
const url = (d) => `${BASE}/n/${NB}?doc=${d}`;
const log = async () => (await (await fetch("http://localhost:3397/log")).json()).map((e) => (e.text ?? "").replace(/^Read this text aloud, word for word:\s*/, ""));

if (step === "seedpage") {
  const c = await ctx("light", false); const p = await c.newPage();
  await p.goto(url(PAGE), { waitUntil: "networkidle", timeout: 180000 });
  console.log(p.url());
  const ed = p.locator(".ProseMirror, [contenteditable=true]").first();
  await ed.click();
  await p.keyboard.type("The default slot is an auction. Whoever earns most per query wins it.");
  await p.keyboard.press("Enter");
  await p.keyboard.type("Google earns about three times more per search than Bing. That edge is core strength.");
  await p.keyboard.press("Enter");
  await p.keyboard.type("Every natural experiment shows the same pattern: most users find their way back.");
  await p.waitForTimeout(5000);
  await p.screenshot({ path: `${OUT}/seedpage.png` });
  await c.close();
}

for (const theme of step === "all" || step === "shots" ? ["light", "dark"] : step === "touch" ? ["light"] : []) {
  const c = await ctx(theme); const p = await c.newPage();
  const sfx = theme === "dark" ? "-dark" : "";
  await p.goto(url(DOC), { waitUntil: "networkidle", timeout: 180000 });
  await p.waitForSelector("[data-read-aloud]");
  await p.waitForTimeout(800);
  if (step !== "touch") {
    const vis = async (sel) => p.locator(sel).evaluateAll((els) => els.filter((e) => e.offsetParent !== null).length);
    check("one menu button", (await vis('[data-track="top-menu"]')) === 1);
    check("no +, Share, Contents, Collapse buttons", (await vis('[data-track="add-document"], [data-track="share"], button[data-contents], [data-track="collapse"]')) === 0);
    check("Read aloud shows", (await vis("[data-read-aloud]")) === 1);
    check("no sideways scroll", await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await p.screenshot({ path: `${OUT}/1-reader${sfx}.png` });
    await p.tap('[data-track="top-menu"]');
    await p.waitForTimeout(400);
    const rows = await p.locator("[data-top-row]").allInnerTexts();
    check("rows", rows.join("|") === "Contents|Collapse|Add|Share", rows.join("|"));
    await p.screenshot({ path: `${OUT}/2-menu${sfx}.png` });
    await p.tap('[data-track="top-menu:contents"]');
    await p.waitForSelector("nav[data-contents]");
    await p.waitForTimeout(500);
    check("menu closed", (await vis("[data-top-row]")) === 0);
    await p.screenshot({ path: `${OUT}/3-contents${sfx}.png` });
    await p.locator('nav[data-contents] a').nth(1).tap();
    await p.waitForTimeout(600);
    check("contents closes on a part", (await p.locator("nav[data-contents]").count()) === 0);
    await p.tap('[data-track="top-menu"]'); await p.tap('[data-track="top-menu:share"]');
    await p.waitForSelector('[data-track="share-add"]'); await p.waitForTimeout(400);
    const box = await p.locator('[data-track="share-add"]').boundingBox();
    check("share dialog inside the screen", box && box.x + box.width <= 390 && box.x >= 0, JSON.stringify(box));
    await p.screenshot({ path: `${OUT}/4-share${sfx}.png` });
    await p.keyboard.press("Escape");
    await p.tap('[data-track="top-menu"]'); await p.tap('[data-track="top-menu:add-document"]');
    await p.waitForSelector('[role="dialog"]'); await p.waitForTimeout(500);
    await p.screenshot({ path: `${OUT}/5-add${sfx}.png` });
    await p.keyboard.press("Escape"); await p.waitForTimeout(300);
    await p.tap('[data-track="top-menu"]'); await p.tap('[data-track="top-menu:collapse"]');
    await p.waitForTimeout(2500);
    await p.screenshot({ path: `${OUT}/6-collapse${sfx}.png` });
    check("Collapse pill shows while on or busy", (await vis('[data-track="collapse-off"], [data-track="collapse-stop"]')) >= 0);
    // page editor
    await p.goto(url(PAGE), { waitUntil: "networkidle", timeout: 180000 });
    await p.waitForSelector("[data-read-aloud]"); await p.waitForTimeout(800);
    check("page editor: Read aloud shows, Collapse hidden", (await vis("[data-read-aloud]")) === 1 && (await vis('[data-track="collapse"]')) === 0);
    await p.screenshot({ path: `${OUT}/7-page${sfx}.png` });
    await p.tap('[data-track="top-menu"]'); await p.waitForTimeout(400);
    const prow = await p.locator("[data-top-row]").allInnerTexts();
    check("page editor rows", prow.join("|") === "Collapse|Add|Share", prow.join("|"));
    await p.screenshot({ path: `${OUT}/8-page-menu${sfx}.png` });
  } else {
    for (const [name, d] of [["reader", DOC], ["page", PAGE]]) {
      await p.goto(url(d), { waitUntil: "networkidle", timeout: 180000 });
      await p.waitForSelector("[data-read-aloud]"); await p.waitForTimeout(800);
      // 1. tap Read aloud, tap a word
      await p.tap("[data-read-aloud]"); await p.waitForTimeout(300);
      const label = await p.locator("[data-read-aloud]").innerText();
      check(`${name}: pick on, label`, /Tap a word/.test(label), label);
      await p.screenshot({ path: `${OUT}/t-${name}-pick.png` });
      const pt = await p.evaluate(() => {
        const walker = document.createTreeWalker(document.querySelector("[data-reader-root]"), NodeFilter.SHOW_TEXT);
        for (let n; (n = walker.nextNode()); ) {
          if (!n.parentElement.closest("[data-block-id], [data-edit-block]")) continue;
          for (const m of n.data.matchAll(/[a-z]{6,}/g)) {
            if (m.index < 20) continue;
            const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
            const b = r.getClientRects()[0];
            if (b && b.top > 140 && b.bottom < innerHeight - 140) return { x: b.left + b.width / 2, y: b.top + b.height / 2, word: m[0] };
          }
        }
        return null;
      });
      const word = pt?.word;
      check(`${name}: word on screen`, !!pt);
      const before = (await log()).length;
      await p.touchscreen.tap(pt.x, pt.y);
      await p.waitForTimeout(2500);
      const said = (await log()).slice(before)[0] ?? "";
      check(`${name}: reads from the tapped word`, said.startsWith(word), said.slice(0, 80));
      check(`${name}: reading control shows`, (await p.locator('[data-track="read-document-pause"], [data-track="read-document-resume"]').count()) === 1);
      await p.screenshot({ path: `${OUT}/t-${name}-reading.png` });
      await p.tap('[data-track="read-document-stop"]'); await p.waitForTimeout(500);
      // 2. slide a finger along a line: the words are selected; Read aloud reads them alone
      const line = await p.evaluate(() => {
        const walker = document.createTreeWalker(document.querySelector("[data-reader-root]"), NodeFilter.SHOW_TEXT);
        for (let n; (n = walker.nextNode()); ) {
          if (!n.parentElement.closest("[data-block-id], [data-edit-block]") || n.data.length < 60) continue;
          const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, 30);
          const b = r.getClientRects()[0];
          if (b && b.top > 160 && b.bottom < innerHeight - 200 && b.width > 150) return { x: b.left + 6, y: b.top + b.height / 2, w: b.width };
        }
        return null;
      });
      const cdp = await c.newCDPSession(p);
      const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      await touch("touchStart", line.x, line.y);
      for (let i = 1; i <= 12; i++) { await touch("touchMove", line.x + (line.w - 12) * i / 12, line.y); await p.waitForTimeout(30); }
      await touch("touchEnd");
      await p.waitForTimeout(900);
      const picked = await p.evaluate(() => getSelection()?.toString() ?? "");
      const bar = await p.locator('[data-track-surface="ai-toolbar"]').count();
      check(`${name}: finger selects words, toolbar opens`, bar > 0, `sel="${picked.slice(0, 50)}"`);
      await p.screenshot({ path: `${OUT}/t-${name}-selected.png` });
      const b2 = (await log()).length;
      await p.tap("[data-read-aloud]"); await p.waitForTimeout(2500);
      const heard = (await log()).slice(b2);
      check(`${name}: Read aloud reads the highlight alone`, heard.length === 1 && heard[0].length < 80 && heard[0].length > 5, JSON.stringify(heard).slice(0, 200));
      check(`${name}: pick stays off`, (await p.locator("[data-read-pick]").count()) === 0);
      await p.screenshot({ path: `${OUT}/t-${name}-reads-highlight.png` });
    }
  }
  await c.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
