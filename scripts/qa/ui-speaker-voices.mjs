// Speaker voices in the reader (SPEC.md §6): Read aloud on a conversation
// reads each speaker in a voice of their own. Against the stand-ins:
//
//   node scripts/qa/mock-live.mjs &                      # :3397
//   MOCK_ANSWERS=<file> node scripts/qa/mock-kimi.mjs &   # :3399, the two answers below
//   node scripts/qa/seed-speakers.mjs                     # prints the ids
//   NB=<notebookId> LABELED=<id> UNLABELED=<id> node scripts/qa/ui-speaker-voices.mjs
//
// MOCK_ANSWERS: [{"match": "Its speakers, as the document labels them", "text": "{\"genders\": [\"male\", \"female\"]}"},
//   {"match": "written with no speaker labels", "text": "{\"speakers\": [{\"name\": \"Interviewer\", \"gender\": \"unknown\"},
//   {\"name\": \"Ada Park\", \"gender\": \"female\"}], \"lines\": [[2,0],[3,1],[4,0],[5,1],[6,1],[7,0],[8,1]]}"}]
// SHOTS=<dir> keeps a picture of each reading. No call leaves this machine.
import { chromium } from "playwright-core";

const BASE = process.env.BASE ?? "http://localhost:3111";
const LIVE = process.env.MOCK_LIVE ?? "http://localhost:3397";
const { NB, LABELED, UNLABELED, SHOTS } = process.env;

let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });

/** Read the document aloud to its end: [the words a session read, its voice]. */
async function reading(documentId, voice, shot) {
  await fetch(`${LIVE}/log`, { method: "DELETE" });
  const page = await context.newPage();
  await page.addInitScript((v) => localStorage.setItem("voice", v), voice);
  await page.goto(`${BASE}/n/${NB}?doc=${documentId}`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.click('[data-track="read-document"]');
  await page.waitForSelector("[data-read-aloud-mark]", { timeout: 30_000 });
  if (SHOTS && shot) {
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${SHOTS}/${shot}.png` });
  }
  await page.waitForSelector('[data-track="read-document"]', { timeout: 120_000 });
  await page.close();
  const log = await (await fetch(`${LIVE}/log`)).json();
  return log
    .filter((e) => e.text)
    .map((e) => [
      e.text.replace(/^Read this text aloud, word for word:\n\n/, ""),
      e.setup?.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName ?? e.setup?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName,
    ]);
}
const voiceOf = (read, start) => read.find(([text]) => text.startsWith(start))?.[1];
const table = (read) => read.map(([text, voice]) => `    ${String(voice).padEnd(8)} ${text.slice(0, 70)}`).join("\n");

const a = await reading(LABELED, "female", "1-labels");
console.log(table(a));
check("the words outside the conversation: the voice picked in Settings", voiceOf(a, "Jane Goodall on patience") === "Kore" && voiceOf(a, "The following is") === "Kore" && voiceOf(a, "Jane Goodall is a primatologist") === "Kore");
check("the first speaker, a man: Charon, the label read once", voiceOf(a, "Lex Fridman: What did") === "Charon" && voiceOf(a, "How did that feel?") === "Charon" && voiceOf(a, "What would you tell") === "Charon");
check("the second speaker, a woman: Aoede, the label read once", voiceOf(a, "Jane Goodall: Patience.") === "Aoede" && voiceOf(a, "Like being trusted") === "Aoede");
check("a paragraph with no label is the speaker's before it", voiceOf(a, "And then one day") === "Aoede");
check("no label is read twice", a.filter(([text]) => /^(Lex Fridman|Jane Goodall): /.test(text)).length === 2);

const b = await reading(UNLABELED, "male", "2-no-labels");
console.log(table(b));
check("no labels: the introduction in the voice picked in Settings", voiceOf(b, "Ada Park runs") === "Puck");
check("no labels: the interviewer, no gender known, in a man's voice beside a woman", voiceOf(b, "Why did battery") === "Charon" && voiceOf(b, "Is that rate") === "Charon" && voiceOf(b, "What should a city") === "Charon");
check("no labels: the guest, a woman, in a woman's voice", voiceOf(b, "Scale, mostly.") === "Aoede" && voiceOf(b, "After that the gains") === "Aoede" && voiceOf(b, "Plan for storage") === "Aoede");

await browser.close();
console.log(failed === 0 ? "\nall passed" : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
