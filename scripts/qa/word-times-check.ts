// The word being read aloud (lib/voice/word-times.ts): on a voice made here
// with known word times, the word found at a moment is the word spoken, or
// the word beside it. The voice: a tone per word, as long as the word's
// letters at a pace that wanders, silence after a comma and a sentence end.
// Run: npx tsx scripts/qa/word-times-check.ts
import { Pauses, readWords, wordAt, type Heard } from "../../src/lib/voice/word-times";

const RATE = 24_000;
const SENTENCES = [
  "The committee met on 14 March, and it held rates at 5.25 percent.",
  "Nobody expected that; the market had priced a cut.",
  "Why did they wait?",
  "Inflation, which had fallen for six months, rose again in February: rents, insurance, and energy all went up.",
  "A cut now would have looked careless.",
  "So they waited — and said so plainly.",
  "Housing is where the pressure shows first, because a mortgage is the largest loan most households ever take.",
  "Builders slow down. Buyers hold off. Sellers stay put.",
];

let seed = 7;
const random = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

/** A voice for `text`: its samples, and when each word starts and ends. */
function voice(text: string, pace: number) {
  const words = readWords(text);
  const samples: number[] = [];
  const times: { start: number; end: number }[] = [];
  const silence = (seconds: number) => {
    for (let i = 0; i < seconds * RATE; i++) samples.push(0);
  };
  silence(0.3);
  // The pace wanders slowly, as a voice's does.
  let drift = 1;
  for (const word of words) {
    drift = Math.max(0.75, Math.min(1.3, drift + (random() - 0.5) * 0.12));
    const seconds = word.units * pace * drift * (0.8 + random() * 0.4);
    const start = samples.length / RATE;
    for (let i = 0; i < seconds * RATE; i++) samples.push(0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE));
    times.push({ start, end: samples.length / RATE });
    if (word.pause >= 7) silence(0.35 + random() * 0.4);
    else if (word.pause > 0) silence(0.1 + random() * 0.25);
  }
  silence(0.4);
  return { words, samples: new Float32Array(samples), times };
}

let failed = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${detail}`);
  if (!ok) failed++;
};

/** How far the word found is from the word spoken, over the voice: the
    share of moments within one word, and the farthest, in words. */
function score(v: ReturnType<typeof voice>, heardAt: (seconds: number) => Heard) {
  let near = 0;
  let n = 0;
  let worst = 0;
  for (let k = 0; k < v.times.length; k++) {
    for (const share of [0.2, 0.5, 0.8]) {
      const t = v.times[k].start + (v.times[k].end - v.times[k].start) * share;
      const found = wordAt(v.words, heardAt(t), t);
      const off = Math.abs((found?.index ?? -99) - k);
      if (off <= 1) near++;
      worst = Math.max(worst, off);
      n++;
    }
  }
  return { near: near / n, worst };
}

const text = Array.from({ length: 4 }, () => SENTENCES.join(" ")).join(" ");
for (const pace of [0.055, 0.068, 0.085]) {
  const v = voice(text, pace);
  const all = new Pauses(RATE);
  all.push(v.samples);
  all.end();
  const whole = all.heard;
  const seconds = v.samples.length / RATE;
  const label = `${v.words.length} words, ${seconds.toFixed(0)} s, ${pace} s a unit`;

  const a = score(v, () => whole);
  check(`whole audio, ${label}`, a.near >= 0.97 && a.worst <= 2, `${(a.near * 100).toFixed(1)}% within one word, farthest ${a.worst}`);

  const plain = score(v, () => ({ ...whole, pauses: [] }));
  console.log(`     with no pauses matched: ${(plain.near * 100).toFixed(1)}% within one word, farthest ${plain.worst}`);
  check(`the pauses help, ${label}`, a.near >= plain.near && a.worst <= plain.worst, `${a.worst} against ${plain.worst}`);

  // The audio comes as it plays: at each moment only what has come is known.
  const b = score(v, (t) => {
    const part = new Pauses(RATE);
    part.push(v.samples.subarray(0, Math.min(v.samples.length, Math.round((t + 1) * RATE))));
    return part.heard;
  });
  check(`audio still coming, ${label}`, b.near >= 0.9 && b.worst <= 4, `${(b.near * 100).toFixed(1)}% within one word, farthest ${b.worst}`);
}

// Words: punctuation alone is a pause, a number is one word, Chinese is read by the character.
const w = readWords("So they waited — and said 33.75, plainly.");
check("words", w.length === 7 && w[2].pause > 0 && "So they waited — and said 33.75, plainly.".slice(w[5].start, w[5].end) === "33.75,", w.map((x) => x.units).join(" "));
check("Chinese", readWords("利率上升。房价下跌").length === 8, String(readWords("利率上升。房价下跌").length));
const glide = wordAt(readWords("one two three"), { start: 0, end: 3, pauses: [] }, 0.1);
check("on a word at its start", glide?.index === 0 && glide.glide === 0, JSON.stringify(glide));

process.exit(failed ? 1 : 0);
