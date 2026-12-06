// The clean-up of voice typing (SPEC.md §6, lib/voice/clean.ts) in a real
// browser. Chromium takes a looping recording as its microphone; the
// stand-in for xAI answers each phrase with spoken words, fillers and all,
// and the model mock answers the clean-up. Checked: the words are typed as
// they are said, the microphone turned off puts the cleaned text in their
// place, Undo brings the words back, and a press on Add note waits for the
// clean-up.
//
//   MOCK_STT_PHRASES='["So, um, I think the the main point is","uh, that rates, no, I mean prices, rose in March.","And, you know, wages did not keep up."]' node scripts/qa/mock-services.mjs &
//   MOCK_ANSWERS=<file> node scripts/qa/mock-kimi.mjs &   (match "written out by a speech service")
//   XAI_API_KEY=mock XAI_API_URL=http://localhost:3398/v1/stt ANTHROPIC_API_KEY=mock ANTHROPIC_BASE_URL=http://localhost:3399/v1 npm run dev -- --port 3311
//   node scripts/qa/ui-voice-clean.mjs <notebookId> [outDir]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const [NB, OUT = "scripts/qa/out"] = process.argv.slice(2);
if (!NB) {
  console.error("usage: node scripts/qa/ui-voice-clean.mjs <notebookId> [outDir]");
  process.exit(2);
}
const BASE = process.env.QA_BASE ?? "http://localhost:3311";
const CLEAN = "I think the main point is that prices rose in March. And wages did not keep up.";

let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

/** 1.3 s of sound shaped like syllables, then 1.6 s of silence: 16-bit mono. */
function microphoneFile() {
  const rate = 48_000;
  const sound = Math.round(1.3 * rate);
  const total = Math.round(2.9 * rate);
  const pcm = Buffer.alloc(total * 2);
  for (let i = 0; i < sound; i++) {
    const t = i / rate;
    const syllable = 0.5 + 0.5 * Math.sin(2 * Math.PI * 5 * t);
    const voice = Math.sin(2 * Math.PI * 180 * t) + 0.6 * Math.sin(2 * Math.PI * 720 * t) + 0.4 * Math.sin(2 * Math.PI * 1900 * t);
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, 0.3 * syllable * voice)) * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "unitos-voice-")), "microphone.wav");
  fs.writeFileSync(file, Buffer.concat([header, pcm]));
  return file;
}

const browser = await chromium.launch({
  executablePath: "/opt/pw-browsers/chromium",
  headless: true,
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    `--use-file-for-fake-audio-capture=${microphoneFile()}`,
  ],
});
const context = await browser.newContext({ viewport: { width: 393, height: 852 }, permissions: ["microphone"] });
const page = await context.newPage();
const box = () => page.inputValue("[data-phone-box]");
const status = () => page.locator('[role="status"]').first().innerText().catch(() => "");

const MOCK = process.env.MOCK_SERVICES ?? "http://localhost:3398";
// The phrases start from the first.
await fetch(`${MOCK}/v1/stt/log`, { method: "DELETE" });
await page.goto(`${BASE}/phone?p=${NB}`, { waitUntil: "networkidle", timeout: 120_000 });
await page.waitForSelector("[data-phone-box]");
const service = await page.evaluate(() => fetch("/api/speech/transcribe").then((r) => r.json()));
check("the server says the clean-up has its model", service.clean === true, JSON.stringify(service));
await page.fill("[data-phone-box]", "My note. ");
await page.waitForTimeout(300);

// The words are typed as they are said, fillers and all.
await page.click('[data-track="phone-voice"]');
await page.waitForFunction(() => /wages did not keep up\./.test(document.querySelector("[data-phone-box]").value), null, { timeout: 60_000 });
const raw = await box();
check("the words are typed as they are said", /^My note\. So, um, I think the the main point is uh, that rates/.test(raw), JSON.stringify(raw));
await page.screenshot({ path: `${OUT}/voice-clean-1-as-said.png` });

// The microphone turns off: the cleaned text takes the place of the words.
await page.click('[data-track="phone-voice"]');
await page.waitForFunction(() => /Cleaning up/.test(document.querySelector('[role="status"]')?.textContent ?? ""), null, { timeout: 15_000 });
check("the card says Cleaning up…", /Cleaning up…/.test(await status()), await status());
await page.screenshot({ path: `${OUT}/voice-clean-2-cleaning.png` });
await page.waitForFunction((clean) => document.querySelector("[data-phone-box]").value.includes(clean), CLEAN, { timeout: 30_000 });
await page.waitForFunction(() => !document.querySelector('[role="status"]'), null, { timeout: 15_000 });
const cleaned = await box();
check("the cleaned text takes the place of the words; the words typed by hand stay", cleaned.startsWith(`My note. ${CLEAN}`) && !/um|the the|you know/.test(cleaned.slice(0, 9 + CLEAN.length)), JSON.stringify(cleaned));
await page.screenshot({ path: `${OUT}/voice-clean-3-cleaned.png` });

// Undo brings the words back as they were said.
await page.focus("[data-phone-box]");
await page.keyboard.press("Control+z");
check("Undo brings the words back", (await box()).includes("So, um, I think the the main point is"), JSON.stringify(await box()));
await page.keyboard.press("Control+Shift+z");

// A press on Add note while words wait for their clean-up waits for it.
await page.fill("[data-phone-box]", "");
await page.click('[data-track="phone-voice"]');
await page.waitForFunction(() => /wages did not keep up\./.test(document.querySelector("[data-phone-box]").value), null, { timeout: 60_000 });
const notes = () => page.locator("[data-phone-note]", { hasText: "the main point is that prices rose" }).count();
const notesBefore = await notes();
await page.click('[data-track="phone-add-note"]');
await page.waitForFunction((n) => [...document.querySelectorAll("[data-phone-note]")].filter((el) => el.textContent.includes("the main point is that prices rose")).length > n, notesBefore, { timeout: 30_000 });
const saved = await page.locator("[data-phone-note]").first().innerText();
check("the note added holds the cleaned text", saved.includes(CLEAN) && !/\bum\b|the the/.test(saved), JSON.stringify(saved));
check("Add note ran once", (await notes()) === notesBefore + 1);
if (await page.locator('[data-track="phone-voice"][aria-pressed="true"]').count()) await page.click('[data-track="phone-voice"]');

// The clean-up fails: the words stay as typed.
const page2 = await context.newPage();
await page2.route("**/api/speech/clean", (route) => route.fulfill({ status: 502, contentType: "application/json", body: "{}" }));
await page2.goto(`${BASE}/phone?p=${NB}`, { waitUntil: "networkidle", timeout: 120_000 });
await page2.waitForSelector("[data-phone-box]");
await page2.fill("[data-phone-box]", "");
await page2.waitForTimeout(300);
await page2.click('[data-track="phone-voice"]');
await page2.waitForFunction(() => /main point is/.test(document.querySelector("[data-phone-box]").value), null, { timeout: 60_000 });
await page2.click('[data-track="phone-voice"]');
await page2.waitForFunction(() => !document.querySelector('[role="status"]'), null, { timeout: 30_000 });
check("a failed clean-up leaves the words as typed", /So, um, I think the the main point is/.test(await page2.inputValue("[data-phone-box]")), JSON.stringify(await page2.inputValue("[data-phone-box]")));

await browser.close();
console.log(failed === 0 ? "\nAll checks pass." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
