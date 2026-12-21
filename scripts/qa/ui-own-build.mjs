// A refresh in a tab an older build drew changes the page in place
// (lib/own-build.ts), in a real browser, with two real builds. The script
// starts the older build on :3111 and opens three tabs. Then it "deploys":
// the newer build takes :3111 and the older build moves to :3112, as a
// deployment keeps an address of its own. In each tab the reader highlights
// a line, and the save refreshes the page.
//
//   tab 1: the refresh is answered by the tab's build. No page load.
//   tab 2: no request names the tab's build, as before this change. Tab 1's
//          highlights refresh it (one project), and its page loads again.
//   tab 3: the older build is stopped first. The newer build answers. A page load, and the page works.
//
// Build both with `next build --webpack`:
//   OLD_DIR: NEXT_PUBLIC_BUILD=build-a NEXT_PUBLIC_BUILD_HOST=localhost:3112
//   NEW_DIR: NEXT_PUBLIC_BUILD=build-b NEXT_PUBLIC_BUILD_HOST=localhost:3111
//
//   OLD_DIR=<dir> NEW_DIR=<dir> NB=<project> DOCS=<three documents, comma between> node scripts/qa/ui-own-build.mjs [outDir]
//
// DATABASE_URL and DIRECT_URL are set; sign-in is off. Each document holds
// three or more paragraphs of 13 or more words (scripts/qa/seed.mjs makes them).
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const { NB, OLD_DIR, NEW_DIR } = process.env;
const DOCS = (process.env.DOCS ?? "").split(",");
const OUT = process.argv[2] ?? "scripts/qa/out";
mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:3111";
let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function start(dir, port, env = {}) {
  const child = spawn("npx", ["next", "start", "-p", String(port)], { cwd: dir, env: { ...process.env, ...env }, stdio: "ignore", detached: true });
  return { stop: () => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } } };
}
async function up(port, build) {
  for (let i = 0; i < 90; i++) {
    try {
      const res = await fetch(`http://localhost:${port}/api/build`);
      if (res.ok && (await res.json()).build === build) return;
    } catch { /* not yet */ }
    await sleep(1000);
  }
  throw new Error(`:${port} did not answer as ${build}`);
}

let old = start(OLD_DIR, 3111);
await up(3111, "build-a");
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/opt/pw-browsers/chromium", headless: true });

async function open(name, DOC, { strip = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const state = { name, loads: 0, refreshes: [] };
  page.on("load", () => state.loads++);
  // As before this change: the tab's fetch cannot be replaced, so no
  // request names the tab's build.
  if (strip) {
    await page.addInitScript(() => {
      const native = window.fetch;
      Object.defineProperty(window, "fetch", { configurable: true, get: () => native, set: () => undefined });
    });
  }
  page.on("response", async (res) => {
    const req = res.request();
    if (process.env.QA_DEBUG && !/_next\/static|\/sync|presence/.test(req.url())) {
      let head = "";
      if (req.headers()["rsc"] === "1") head = (await res.text().catch(() => "")).slice(0, 160);
      console.log("   ", name, req.method(), res.status(), req.url().replace(BASE, "").slice(0, 90), req.headers()["rsc"] ? "rsc" : "", head);
    }
    if (req.headers()["rsc"] !== "1" || req.headers()["next-router-prefetch"]) return;
    state.refreshes.push({ status: res.status(), named: req.headers()["x-unitos-build-host"] ?? "", own: res.headers()["x-unitos-own-build"] ?? "" });
  });
  await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "load", timeout: 180000 });
  await page.waitForSelector("[data-reader-root]", { timeout: 60000 });
  await page.waitForTimeout(3000);
  return { page, context, state };
}

const marks = (page) => page.evaluate(() => document.querySelectorAll("[data-reader-root] mark, [data-reader-root] [data-note-id], [data-reader-root] [data-annotation-id]").length);
const build = (page) => page.evaluate(() => fetch("/api/build").then((r) => r.json()).then((d) => d.build));

// The reader highlights words of the nth long paragraph: the save refreshes.
async function highlight(page, nth) {
  const para = page.locator("[data-reader-root] [data-block-id]").filter({ hasText: /\S{3,}(\s+\S+){12,}/ }).nth(nth);
  await para.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(800);
  const box = await para.boundingBox();
  await page.mouse.move(box.x + 10, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 12, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(1000);
  const dot = await page.locator('[data-track^="highlight:"]').first().boundingBox();
  await page.mouse.click(dot.x + dot.width / 2, dot.y + dot.height / 2);
}

const one = await open("own build", DOCS[0]);
const two = await open("header stripped", DOCS[1], { strip: true });
const three = await open("older build gone", DOCS[2]);

// The deploy.
const loadsAtDeploy = two.state.loads, threeAtDeploy = three.state.loads;
old.stop();
await sleep(1500);
const next = start(NEW_DIR, 3111, { BUILD_HOST_ALLOW: "http://localhost:3112" });
old = start(OLD_DIR, 3112);
await up(3111, "build-b");
await up(3112, "build-a");

// One request says whether the older build answers through the newer one.
{
  const res = await fetch(`${BASE}/api/build`, { headers: { "x-unitos-build-host": "localhost:3112" } });
  check("the build route, asked with the header, answers as the older build", (await res.json()).build === "build-a" && res.headers.get("x-unitos-own-build") === "1");
  const other = await fetch(`${BASE}/api/build`, { headers: { "x-unitos-build-host": "example.com" } });
  check("an address that is no build of the project is not fetched", (await other.json()).build === "build-b" && !other.headers.get("x-unitos-own-build"));
}

// Tab 1: the fix.
{
  const { page, state } = one;
  await page.bringToFront();
  await page.waitForTimeout(9000); // one sync poll
  check("the server the tab talks to is the newer build", (await build(page)) === "build-b");
  const loads = state.loads, before = await marks(page);
  state.refreshes.length = 0;
  await page.screenshot({ path: `${OUT}/1-before-highlight.png` });
  await highlight(page, 0);
  await page.waitForTimeout(8000);
  await page.screenshot({ path: `${OUT}/2-highlight-no-load.png` });
  const fromOwn = state.refreshes.filter((r) => r.own === "1");
  check("the refresh names the tab's build", state.refreshes.some((r) => r.named === "localhost:3112"), JSON.stringify(state.refreshes));
  check("the tab's build answers the refresh", fromOwn.length > 0 && fromOwn.every((r) => r.status === 200), JSON.stringify(state.refreshes));
  check("no page load after the highlight", state.loads === loads, `loads ${state.loads - loads}`);
  check("the highlight is in the text", (await marks(page)) > before, `${before} -> ${await marks(page)}`);
  // A second action, and a third: still in place.
  await highlight(page, 1);
  await page.waitForTimeout(6000);
  await highlight(page, 2);
  await page.waitForTimeout(6000);
  check("no page load after two more highlights", state.loads === loads, `loads ${state.loads - loads}`);
  await page.screenshot({ path: `${OUT}/3-three-highlights-no-load.png` });
}

// Tab 2: as before this change. The three tabs show one project, so tab
// 1's highlights refresh tab 2 through the sync poll: its page loaded again.
{
  const { page, state } = two;
  await page.bringToFront();
  await page.waitForTimeout(9000);
  check("without the header the page loads again (the report)", state.loads > loadsAtDeploy, `loads ${state.loads - loadsAtDeploy}`);
  check("the tab with the header took the same refreshes with no load", three.state.loads === threeAtDeploy && three.state.refreshes.some((r) => r.own === "1"), `loads ${three.state.loads - threeAtDeploy}`);
}

// Tab 3: the older build is gone; the newer build answers, with a page load.
{
  old.stop();
  await sleep(1500);
  const miss = await fetch(`${BASE}/api/build`, { headers: { "x-unitos-build-host": "localhost:3112" } });
  check("the build route says the older build gave no answer", (await miss.json()).build === "build-b" && miss.headers.get("x-unitos-own-build-miss") === "error", String(miss.headers.get("x-unitos-own-build-miss")));
  const { page, state } = three;
  await page.bringToFront();
  await page.waitForTimeout(9000);
  const loads = state.loads;
  await highlight(page, 0);
  await page.waitForTimeout(12000);
  check("with the older build gone the page loads again", state.loads > loads, `loads ${state.loads - loads}`);
  check("the page works after that load", await page.locator("[data-reader-root]").count() === 1);
  // The tab is on the newer build now: a highlight refreshes in place.
  const again = state.loads;
  state.refreshes.length = 0;
  await highlight(page, 1);
  await page.waitForTimeout(8000);
  check("on the newer build a highlight loads nothing", state.loads === again, `loads ${state.loads - again}`);
  await page.screenshot({ path: `${OUT}/4-after-fallback-load.png` });
}

await browser.close();
next.stop();
old.stop();
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
