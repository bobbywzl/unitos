// The word being read aloud, and the Go to button (SPEC.md §6, Voice).
// Against the stand-in voice, which reads 50 ms a letter and pauses at
// commas and sentence ends:
//
//   MOCK_LIVE_PACE=1 node scripts/qa/mock-live.mjs &   # :3397
//   node scripts/qa/seed.mjs                            # prints the ids
//   NB=<notebookId> DOC=<documentId> node scripts/qa/ui-read-aloud-word.mjs
//
// SHOTS=<dir> keeps pictures. No call leaves this machine.
import { chromium } from "playwright-core";

const BASE = process.env.BASE ?? "http://localhost:3111";
const { NB, DOC, SHOTS } = process.env;

let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: process.env.DARK ? "dark" : "light" })).newPage();
if (process.env.DARK) await page.addInitScript(() => localStorage.setItem("theme", "dark"));
await page.goto(`${BASE}/n/${NB}?doc=${DOC}`, { waitUntil: "networkidle", timeout: 120_000 });

/** The mark now: its box, the word under it, and whether it is in the pane. */
const mark = () =>
  page.evaluate(() => {
    const el = document.querySelector("[data-read-aloud-word]");
    if (!el || getComputedStyle(el).display === "none") return null;
    const r = el.getBoundingClientRect();
    const p = document.caretPositionFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    let word = "";
    if (p && p.offsetNode.nodeType === 3) {
      const data = p.offsetNode.data;
      let a = p.offset;
      let b = p.offset;
      while (a > 0 && /\S/.test(data[a - 1])) a--;
      while (b < data.length && /\S/.test(data[b])) b++;
      word = data.slice(a, b);
    }
    return { left: r.left, top: r.top, width: r.width, word, inView: r.top >= 0 && r.bottom <= innerHeight, block: getComputedStyle(document.querySelector("[data-read-aloud-mark]")).display };
  });
const shot = async (name) => SHOTS && (await page.screenshot({ path: `${SHOTS}/${name}.png` }));

// Read from the paragraph's first word.
await page.click('[data-track="read-document"]');
const paragraph = page.getByText("Google pays roughly $42 billion", { exact: false }).first();
const text = await paragraph.evaluate((el) => el.closest("[data-block-id]")?.textContent ?? "");
await paragraph.click({ position: { x: 6, y: 10 } });
await page.waitForSelector("[data-read-aloud-word]", { state: "visible", timeout: 30_000 });

// The mark over 8 seconds, every 40 ms.
const seen = [];
const from = Date.now();
while (Date.now() - from < 8000) {
  const m = await mark();
  if (m) seen.push({ ...m, at: Date.now() - from });
  if (seen.length === 60) await shot("1-word-mark");
  await page.waitForTimeout(40);
}
const order = [];
for (const s of seen) if (s.word && order[order.length - 1] !== s.word) order.push(s.word);
// A word drawn in two text nodes shows as two: the letters are compared.
const letters = (t) => [...t].filter((c) => /[\p{L}\p{N}]/u.test(c)).join("");
const expected = letters(text);
let k = 0;
let inOrder = 0;
for (const w of order) {
  const at = expected.indexOf(letters(w), k);
  if (at >= 0 && at - k <= 12) {
    inOrder++;
    k = at + letters(w).length;
  }
}
console.log(`    words under the mark: ${order.join(" ")}`);
check("the mark is on a word, never the whole paragraph", seen.length > 100 && seen.every((s) => s.block === "none" && s.width < 220), `${seen.length} samples, widest ${Math.max(...seen.map((s) => s.width)).toFixed(0)}px`);
check("the mark goes through the words in the text's order", order.length >= 12 && inOrder >= order.length - 1, `${inOrder} of ${order.length} in order, to letter ${k} of the text`);
// 8 s at 50 ms a letter and a space: about 120 letters, less the start and the pauses.
check("the mark keeps the voice's pace", k >= 80 && k <= 130, `at letter ${k} after 8 s`);
const places = new Set(seen.map((s) => `${s.left.toFixed(0)}:${s.top.toFixed(0)}`)).size;
check("the mark glides: more places than words", places > order.length * 1.5, `${places} places, ${order.length} words`);

// Pause holds the mark; Resume moves it on.
await page.click('[data-track="read-document-pause"]');
await page.waitForTimeout(500);
const held = await mark();
await page.waitForTimeout(1200);
const still = await mark();
check("Pause holds the mark", held && still && Math.abs(held.left - still.left) < 1 && held.top === still.top);
await shot("2-paused-go-to-button");
await page.click('[data-track="read-document-resume"]');
await page.waitForTimeout(1500);
const moved = await mark();
check("Resume moves it on", moved && (Math.abs(moved.left - still.left) > 1 || moved.top !== still.top));

// The reader scrolls away: the pane stays. Go to brings the word back.
await page.evaluate(() => {
  const pane = document.querySelector("[data-read-aloud-word]").parentElement;
  let el = pane;
  while (el && el.scrollHeight <= el.clientHeight + 4) el = el.parentElement;
  (el ?? pane).scrollBy({ top: 1400 });
});
await page.waitForTimeout(2500);
const away = await mark();
check("the reader scrolled away: the pane does not pull back", away && !away.inView, away ? `mark top ${away.top.toFixed(0)}` : "no mark");
await shot("3-scrolled-away");
await page.click('[data-track="read-document-go-to"]');
await page.waitForTimeout(1500);
const back = await mark();
check("Go to scrolls to the word being read", back && back.inView, back ? `mark top ${back.top.toFixed(0)}` : "no mark");
await shot("4-after-go-to");

// Stop takes the mark away.
await page.click('[data-track="read-document-stop"]');
await page.waitForTimeout(300);
check("Stop removes the mark", (await mark()) === null);

await browser.close();
process.exit(failed ? 1 : 0);
