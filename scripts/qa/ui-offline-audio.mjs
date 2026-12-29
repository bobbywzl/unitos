// Offline audio (SPEC.md §17; lib/offline/audio-save.ts): Save for offline
// keeps the open document's audio, and Read aloud plays it with no voice
// route. Against the stand-ins:
//
//   node scripts/qa/mock-live.mjs &   # :3397
//   node scripts/qa/seed.mjs          # prints the ids
//   NB=<notebookId> DOC=<documentId> node scripts/qa/ui-offline-audio.mjs
//
// No call leaves this machine.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright-core");

const BASE = process.env.BASE ?? "http://localhost:3111";
const { NB, DOC, SHOTS } = process.env;

let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
let speechCalls = 0;
let blockSpeech = false;
await page.route("**/api/speech", (route) => {
  speechCalls++;
  return blockSpeech ? route.abort() : route.continue();
});
const shot = async (name) => SHOTS && (await page.screenshot({ path: `${SHOTS}/${name}.png` }));

await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120_000 });
check("no Save audio button before the project is saved", (await page.locator('[data-track="save-audio"]').count()) === 0);
await shot("1-before");

await page.locator('button[aria-label="Save for offline"]').first().click();
await page.waitForSelector('[data-track="save-audio"]', { timeout: 120_000 });
await shot("2-saving-audio");
await page.waitForSelector('[data-track="save-audio"][data-audio-saved]', { timeout: 300_000 });
await shot("3-audio-saved");
const made = speechCalls;
check("the audio was asked for, piece by piece", made > 0, `${made} pieces`);

const kept = await page.evaluate(async (id) => {
  const cache = await caches.open(`unitos-project-${id}`);
  const keys = (await cache.keys()).map((r) => new URL(r.url).pathname).filter((p) => p.startsWith("/offline-audio/"));
  const clip = keys.find((k) => k.includes("/clip/"));
  const res = clip ? await cache.match(clip) : null;
  return { clips: keys.filter((k) => k.includes("/clip/")).length, mark: keys.some((k) => k.includes("/saved/")), type: res?.headers.get("content-type") ?? null, bytes: res ? (await res.arrayBuffer()).byteLength : 0 };
}, NB);
check("each piece's audio is in the offline copy", kept.clips === made && kept.mark, JSON.stringify(kept));
check("the audio is packed", (kept.type ?? "").startsWith("audio/x-ima-adpcm") && kept.bytes > 1000, `${kept.type}, ${kept.bytes} bytes`);

// Read aloud from the document's first word, with the voice route gone.
blockSpeech = true;
speechCalls = 0;
await page.click('[data-track="read-document"]');
await page.locator("[data-block-id]").first().click({ position: { x: 4, y: 8 } });
await page.waitForSelector('[data-track="read-document-pause"]', { timeout: 30_000 });
const first = await page.evaluate(() => document.querySelector("[data-read-aloud-block]")?.getAttribute("data-read-aloud-block"));
let moved = false;
for (let i = 0; i < 120 && !moved; i++) {
  await page.waitForTimeout(1000);
  moved = (await page.evaluate(() => document.querySelector("[data-read-aloud-block]")?.getAttribute("data-read-aloud-block"))) !== first;
}
const browserVoice = await page.evaluate(() => window.speechSynthesis?.speaking ?? false);
check("Read aloud plays the saved audio, block after block", moved && !browserVoice, `browser voice ${browserVoice}`);
check("no call to the voice route for a saved piece", speechCalls === 0, `${speechCalls} calls`);
await shot("4-reading-saved-audio");
await page.click('[data-track="read-document-stop"]');

await browser.close();
process.exit(failed ? 1 : 0);
