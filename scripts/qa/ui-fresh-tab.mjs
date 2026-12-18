// A tab the reader left takes a deploy's page load while they are away
// (components/fresh-tab.tsx), in a real browser. The script answers
// /api/build as a newer build does, hides the tab (document.hidden), and
// moves the clock.
//
//   NB=<project> DOC=<long document> node scripts/qa/ui-fresh-tab.mjs
//
// The app runs on :3111 with NEXT_PUBLIC_BUILD=build-a and sign-in off; the
// mock model with MOCK_KIMI_DELAY_MS=1500 or more. DOC holds 60 or more
// paragraphs.
import { chromium } from "playwright-core";

const { NB, DOC } = process.env;
const BASE = process.env.QA_BASE ?? "http://localhost:3111";
let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); if (!ok) failed++; };
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium", headless: true });

async function open({ serverBuild }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const state = { loads: 0, serverBuild, asked: 0 };
  page.on("load", () => state.loads++);
  // The tab is hidden while the tab's storage says so: kept across a load.
  await page.addInitScript(() => {
    const hidden = () => sessionStorage.getItem("qa-hidden") === "1";
    Object.defineProperty(document, "hidden", { configurable: true, get: hidden });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden() ? "hidden" : "visible") });
  });
  await page.route(/\/api\/build$/, (route) => { state.asked++; return route.fulfill({ json: { build: state.serverBuild } }); });
  await page.clock.install();
  await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "load", timeout: 180000 });
  await page.waitForSelector("[data-reader-root]", { timeout: 60000 });
  await page.waitForTimeout(4000);
  await page.evaluate(() => { const pane = document.querySelector("[data-reader-root]"); pane.scrollTop = 2400; });
  await page.waitForTimeout(1500);
  const hide = (on) => page.evaluate((v) => { sessionStorage.setItem("qa-hidden", v ? "1" : "0"); document.dispatchEvent(new Event("visibilitychange")); }, on);
  // Minutes pass, one check a minute; each check's answer gets time to land.
  const minutes = async (n) => { for (let i = 0; i < n; i++) { await page.clock.fastForward(61_000); await page.waitForTimeout(2500); } };
  const top = () => page.evaluate(() => Math.round(document.querySelector("[data-reader-root]")?.scrollTop ?? -1));
  return { page, context, state, hide, minutes, top };
}

// 1. Hidden, a newer build, nothing runs: one load, the same place, no second load.
{
  const t = await open({ serverBuild: "build-b" });
  const before = await t.top();
  const loads = t.state.loads;
  await t.hide(true);
  await t.minutes(2);
  await t.page.waitForSelector("[data-reader-root]", { timeout: 60000 });
  await t.page.waitForTimeout(5000);
  check("a hidden tab loads again once a newer build answers", t.state.loads === loads + 1, `loads ${t.state.loads - loads}, asked ${t.state.asked}`);
  const after = await t.top();
  check("the pane stands where it stood", Math.abs(after - before) <= 4, `${before} -> ${after}`);
  await t.minutes(3);
  check("the tab does not load again for the same build", t.state.loads === loads + 1, `loads ${t.state.loads - loads}`);
  await t.context.close();
}

// 2. Visible: never loaded from here.
{
  const t = await open({ serverBuild: "build-b" });
  const loads = t.state.loads;
  await t.minutes(3);
  check("a tab the reader looks at does not load again", t.state.loads === loads && t.state.asked === 0, `loads ${t.state.loads - loads}, asked ${t.state.asked}`);
  // Hidden for under 20 s at the check: no load either.
  await t.page.clock.fastForward(45_000);
  await t.hide(true);
  await t.page.clock.fastForward(16_000);
  await t.page.waitForTimeout(2500);
  check("a tab hidden for a moment does not load again", t.state.loads === loads, `loads ${t.state.loads - loads}`);
  await t.context.close();
}

// 3. Hidden, the same build: no load.
{
  const t = await open({ serverBuild: "build-a" });
  const loads = t.state.loads;
  await t.hide(true);
  await t.minutes(3);
  check("a hidden tab on the server's build does not load again", t.state.loads === loads && t.state.asked >= 2, `loads ${t.state.loads - loads}, asked ${t.state.asked}`);
  await t.context.close();
}

// 4. Hidden, a newer build, the caret in the note box: no load, and the words stay.
{
  const t = await open({ serverBuild: "build-b" });
  const loads = t.state.loads;
  await t.page.evaluate(() => { const box = document.createElement("textarea"); box.id = "qa-box"; document.body.appendChild(box); box.focus(); box.value = "typed words"; });
  await t.hide(true);
  await t.minutes(3);
  const kept = await t.page.evaluate(() => document.getElementById("qa-box")?.value ?? null);
  check("a hidden tab with the caret in a box does not load again", t.state.loads === loads && kept === "typed words", `loads ${t.state.loads - loads}`);
  await t.context.close();
}

// 5. Hidden, a newer build, a write runs: no load until it ends.
{
  const t = await open({ serverBuild: "build-b" });
  const loads = t.state.loads;
  let release;
  const gate = new Promise((r) => (release = r));
  await t.page.route(/\/api\/qa-slow-write$/, async (route) => { await gate; await route.fulfill({ json: { ok: true } }); });
  await t.page.evaluate(() => { void fetch("/api/qa-slow-write", { method: "POST", body: "{}" }).catch(() => undefined); });
  await t.hide(true);
  await t.minutes(3);
  check("a hidden tab does not load again while a write runs", t.state.loads === loads, `loads ${t.state.loads - loads}`);
  release();
  await t.page.waitForTimeout(1000);
  await t.minutes(1);
  await t.page.waitForTimeout(4000);
  check("the tab loads again once the write ends", t.state.loads === loads + 1, `loads ${t.state.loads - loads}`);
  await t.context.close();
}

await browser.close();
console.log(failed ? `${failed} failed` : "all pass");
process.exit(failed ? 1 : 0);
