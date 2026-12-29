// Read aloud with the screen locked (SPEC.md §6, Voice; lib/voice/background.ts):
// a reading holds a silent loop, names the document for the lock screen, and
// takes Play, Pause, and Stop from it. Against the stand-ins:
//
//   MOCK_LIVE_PACE=1 node scripts/qa/mock-live.mjs &   # :3397
//   node scripts/qa/seed.mjs                            # prints the ids
//   NB=<notebookId> DOC=<documentId> node scripts/qa/ui-read-aloud-locked.mjs
//
// A headless browser has no lock screen: the script checks what the page
// hands the system, and presses the lock screen's buttons through the
// handlers the page set. No call leaves this machine.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright-core");

const BASE = process.env.BASE ?? "http://localhost:3111";
const { NB, DOC } = process.env;

let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true });
await page.addInitScript(() => {
  window.__audios = [];
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (!window.__audios.includes(this)) window.__audios.push(this);
    return play.call(this);
  };
  window.__actions = {};
  const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
  navigator.mediaSession.setActionHandler = (action, handler) => {
    window.__actions[action] = handler;
    set(action, handler);
  };
});
const held = () =>
  page.evaluate(() => ({
    loop: window.__audios.filter((a) => a.loop).map((a) => ({ paused: a.paused, time: a.currentTime, duration: a.duration })),
    title: navigator.mediaSession.metadata?.title ?? null,
    state: navigator.mediaSession.playbackState,
    actions: Object.keys(window.__actions).filter((k) => window.__actions[k]),
    session: navigator.audioSession?.type ?? null,
  }));

await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120_000 });
const words = await page.evaluate(() => document.body.innerText);
// A phone at rest shows the phone menu alone: the menu brings Read aloud back.
await page.locator("[data-track=top-menu]").click();
await page.waitForTimeout(500);
await page.click('[data-track="read-document"]');
// A tap at the pane's edge flips: the word is picked in the middle.
await page.locator("[data-block-id]").first().click({ position: { x: 150, y: 8 } });
await page.waitForSelector('[data-track="read-document-pause"]', { timeout: 30_000 });
await page.waitForTimeout(1500);

let h = await held();
check("a silent loop plays while the reading runs", h.loop.length === 1 && !h.loop[0].paused && h.loop[0].time > 0, JSON.stringify(h.loop));
check("the loop is long enough to count as playback", h.loop[0]?.duration >= 10, `${h.loop[0]?.duration} s`);
check("the lock screen gets the document's title", !!h.title && words.includes(h.title), `${h.title}`);
check("the lock screen reads playing", h.state === "playing", h.state);
check("Play, Pause, and Stop are taken", ["play", "pause", "stop"].every((a) => h.actions.includes(a)), h.actions.join(" "));

await page.evaluate(() => window.__actions.pause());
await page.waitForSelector('[data-track="read-document-resume"]', { timeout: 5000 });
h = await held();
check("Pause on the lock screen pauses the reading", h.state === "paused" && h.loop[0].paused, JSON.stringify(h));
await page.evaluate(() => window.__actions.play());
await page.waitForSelector('[data-track="read-document-pause"]', { timeout: 5000 });
h = await held();
check("Play on the lock screen goes on reading", h.state === "playing" && !h.loop[0].paused, JSON.stringify(h));

// The page hidden, as behind a lock: the reading goes on to the next block.
const markAt = () => page.evaluate(() => document.querySelector("[data-read-aloud-block]")?.getAttribute("data-read-aloud-block") ?? null);
const before = await markAt();
await page.evaluate(() => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  document.dispatchEvent(new Event("visibilitychange"));
});
let moved = false;
for (let i = 0; i < 90 && !moved; i++) {
  await page.waitForTimeout(1000);
  moved = (await markAt()) !== before;
}
h = await held();
check("hidden, the reading goes on to the next block", moved && h.state === "playing" && !h.loop[0].paused, `${before} -> ${await markAt()}`);

await page.evaluate(() => window.__actions.stop());
// Read aloud is over: on a phone at rest its button is hidden again.
await page.waitForSelector('[data-track="read-document"]', { state: "attached", timeout: 5000 });
h = await held();
check("Stop ends it: no loop, no title, no handlers", h.loop[0].paused && h.title === null && h.state === "none" && h.actions.length === 0, JSON.stringify(h));

await browser.close();
process.exit(failed ? 1 : 0);
