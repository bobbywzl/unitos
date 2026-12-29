// The word being read aloud (SPEC.md §6, Voice): which word of a piece the
// voice speaks at a moment of its audio. No voice of Read aloud sends word
// times with its audio, so the word is worked out here, from two things the
// page has: the piece's text and the audio's samples.
//
//   1. Each word takes time by its length (its units), and a comma or a
//      sentence end adds a pause after it.
//   2. The audio's own pauses (stretches of silence) are matched to the
//      commas and sentence ends near where rule 1 expects them. Each match
//      pins a place in the text to a moment of the audio, so the word never
//      drifts far, however long the piece.
//
// The browser voice says which word it speaks (boundary events): no work
// here for it.

const NO_SPACE = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}";
const TOKEN = new RegExp(`[${NO_SPACE}]|[^\\s${NO_SPACE}]+`, "gu");
const SOUNDED = /[\p{L}\p{N}]/u;
const NO_SPACE_CHAR = new RegExp(`[${NO_SPACE}]`, "u");

/** Units of pause after a comma, a semicolon, a colon, a dash. */
const SHORT_PAUSE = 3;
/** Units of pause after a sentence end. */
const LONG_PAUSE = 7;

export type ReadWord = {
  /** Where the word stands in the piece's text. */
  start: number;
  end: number;
  /** Where the word starts on the piece's line of units, and how long it is. */
  at: number;
  units: number;
  /** Units of pause after the word: 0 when the next word follows at once. */
  pause: number;
};

/** A piece's words, in order, each with its share of the piece's time. A
    word is a run with no space in it; in a script written with no spaces,
    one character. Punctuation on its own ("—") is no word: it is a pause
    after the word before it. */
export function readWords(text: string): ReadWord[] {
  const words: ReadWord[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const token = m[0];
    const last = words[words.length - 1];
    if (!SOUNDED.test(token)) {
      if (last) last.pause = Math.max(last.pause, /[.!?。！？]/.test(token) ? LONG_PAUSE : SHORT_PAUSE);
      continue;
    }
    let units = 0;
    for (const c of token) {
      if (/\p{N}/u.test(c)) units += 2.5;
      else if (NO_SPACE_CHAR.test(c)) units += 3;
      else if (/\p{L}/u.test(c)) units += 1;
    }
    const close = /[.!?。！？]["'”’)\]]*$/.test(token) ? LONG_PAUSE : /[,;:，；：、—–]["'”’)\]]*$/.test(token) ? SHORT_PAUSE : 0;
    words.push({ start: m.index, end: m.index + token.length, at: 0, units: Math.max(2, units), pause: close });
  }
  let at = 0;
  for (const word of words) {
    word.at = at;
    at += word.units + word.pause;
  }
  return words;
}

/** The length of a piece's line of units. */
export function unitsOf(words: ReadWord[]): number {
  const last = words[words.length - 1];
  return last ? last.at + last.units + last.pause : 0;
}

/** What the page has heard of a piece's audio, in seconds of the audio. */
export type Heard = {
  /** Where the voice starts, after the silence before it. */
  start: number;
  /** Where the voice ends; null while the audio still comes. */
  end: number | null;
  /** The pauses inside the voice, in order. */
  pauses: { start: number; end: number }[];
};

/** Seconds a unit takes when nothing better is known: about 150 words a
    minute. A piece that has played to its end sets it for the next. */
let secondsPerUnit = 0.068;

/** A piece's audio has all come: the next piece starts from its pace. */
export function learnPace(words: ReadWord[], heard: Heard): void {
  const units = unitsOf(words);
  if (heard.end === null || units < 40) return;
  const pace = (heard.end - heard.start) / units;
  if (pace > 0.03 && pace < 0.2) secondsPerUnit = secondsPerUnit * 0.4 + pace * 0.6;
}

type Pin = { unit: number; time: number };
type Line = { pins: Pin[]; pace: number; picked: number };

/** A pause of the audio matched to a pause of the text looks back at most
    this many pauses of the audio and of the text for the match before it. */
const BACK_HEARD = 4;
const BACK_TEXT = 14;

/** The matches of the audio's pauses to the text's pauses that fit best, at
    a pace: [pause of the audio, word the pause follows], in order. The fit
    weighs three things: the voice between two matches runs near the pace; a
    long pause of the audio is not left out; a sentence end of the text is
    not left out. */
function matches(
  words: ReadWord[],
  slots: number[],
  heard: Heard,
  heardPauses: Heard["pauses"],
  pace: number,
): { found: [number, number][]; cost: number } {
  const P = heardPauses.length;
  const S = slots.length;
  if (P === 0 || S === 0) return { found: [], cost: 0 };
  const total = unitsOf(words);
  const skipHeard = (a: number) => 0.3 + Math.min(1.2, (heardPauses[a].end - heardPauses[a].start) * 1.6);
  const skipText = (b: number) => (words[slots[b]].pause >= LONG_PAUSE ? 0.7 : 0.1);
  const heardSum = [0];
  for (let a = 0; a < P; a++) heardSum.push(heardSum[a] + skipHeard(a));
  const textSum = [0];
  for (let b = 0; b < S; b++) textSum.push(textSum[b] + skipText(b));
  const slotEnd = (b: number) => words[slots[b]].at + words[slots[b]].units;
  const slotNext = (b: number) => slotEnd(b) + words[slots[b]].pause;
  // How far the voice between two pins is from the pace.
  const stretch = (seconds: number, units: number) => Math.abs(Math.log(Math.max(0.05, seconds) / Math.max(0.05, units * pace))) * 1.6;
  const fit = (a: number, b: number) => {
    const long = heardPauses[a].end - heardPauses[a].start >= 0.33;
    const sentence = words[slots[b]].pause >= LONG_PAUSE;
    return long === sentence ? 0 : 0.25;
  };
  const cost: number[][] = [];
  const from: ([number, number] | null)[][] = [];
  for (let a = 0; a < P; a++) {
    cost.push(new Array<number>(S).fill(Infinity));
    from.push(new Array<[number, number] | null>(S).fill(null));
    for (let b = 0; b < S; b++) {
      // The first match: every pause before it is left out.
      let best = heardSum[a] + textSum[b] + stretch(heardPauses[a].start - heard.start, slotEnd(b));
      let back: [number, number] | null = null;
      for (let a0 = Math.max(0, a - BACK_HEARD); a0 < a; a0++) {
        for (let b0 = Math.max(0, b - BACK_TEXT); b0 < b; b0++) {
          if (cost[a0][b0] === Infinity) continue;
          const c =
            cost[a0][b0] +
            (heardSum[a] - heardSum[a0 + 1]) +
            (textSum[b] - textSum[b0 + 1]) +
            stretch(heardPauses[a].start - heardPauses[a0].end, slotEnd(b) - slotNext(b0));
          if (c < best) {
            best = c;
            back = [a0, b0];
          }
        }
      }
      cost[a][b] = best + fit(a, b);
      from[a][b] = back;
    }
  }
  // The last match: with the audio's end known, the rest of the text fits
  // the rest of the audio.
  let least = heardSum[P] + (heard.end !== null ? textSum[S] + stretch(heard.end - heard.start, total) : 0);
  let last: [number, number] | null = null;
  for (let a = 0; a < P; a++) {
    for (let b = 0; b < S; b++) {
      let c = cost[a][b] + (heardSum[P] - heardSum[a + 1]);
      if (heard.end !== null) c += textSum[S] - textSum[b + 1] + stretch(heard.end - heardPauses[a].end, total - slotNext(b));
      if (c < least) {
        least = c;
        last = [a, b];
      }
    }
  }
  const out: [number, number][] = [];
  for (let at = last; at; at = from[at[0]][at[1]]) out.unshift([at[0], slots[at[1]]]);
  return { found: out, cost: least };
}

/** The pins from the text's line of units to the audio's seconds: the
    start, each pause of the audio matched to a pause of the text, and the
    end when it is known. The pace holds after the last pin. */
function pinsOf(words: ReadWord[], heard: Heard): Line {
  const total = unitsOf(words);
  const known = heard.end !== null;
  const heardPauses = heard.pauses.filter((p) => p.start > heard.start && (heard.end === null || p.end < heard.end));
  // The last word's pause is the audio's end, not a pause inside it.
  const slots: number[] = [];
  for (let i = 0; i < words.length - 1; i++) if (words[i].pause > 0) slots.push(i);
  let pace = known && total > 0 ? Math.max(0.01, (heard.end! - heard.start) / total) : secondsPerUnit;
  let found: [number, number][] = [];
  /** The pace the matches were made at. */
  let picked = pace;
  if (known) found = matches(words, slots, heard, heardPauses, pace).found;
  else if (heardPauses.length > 0) {
    // The audio's end is not known, so its pace is not: the pace near the
    // last piece's whose matches fit best.
    let least = Infinity;
    // A piece whose pace was found before starts from it, and tries fewer.
    const near = kept && kept.words === words ? kept.line.picked : null;
    const base = near ?? secondsPerUnit;
    for (const step of near ? [0, -1, 1] : [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5]) {
      const tried = base * 1.1 ** step;
      if (tried < 0.035 || tried > 0.16) continue;
      const m = matches(words, slots, heard, heardPauses, tried);
      if (m.cost < least - 1e-9) {
        least = m.cost;
        found = m.found;
        pace = tried;
        picked = tried;
      }
    }
  }
  const out: Pin[] = [{ unit: 0, time: heard.start }];
  for (const [a, i] of found) {
    const end = words[i].at + words[i].units;
    out.push({ unit: end, time: heardPauses[a].start }, { unit: end + words[i].pause, time: heardPauses[a].end });
  }
  const lastPin = out[out.length - 1];
  if (known) {
    if (total > lastPin.unit) {
      pace = Math.max(0.01, (heard.end! - lastPin.time) / (total - lastPin.unit));
      out.push({ unit: total, time: Math.max(heard.end!, lastPin.time) });
    }
  } else if (found.length >= 2) {
    // The pace of the voice between the last few pins holds after them.
    const back = out[Math.max(0, out.length - 9)];
    if (lastPin.unit - back.unit > 25) pace = Math.max(0.03, Math.min(0.2, (lastPin.time - back.time) / (lastPin.unit - back.unit)));
  }
  return { pins: out, pace, picked };
}

// The pins change only when the audio's pauses or its end do: kept between
// the frames that ask for the word.
let kept: { words: ReadWord[]; pauses: number; start: number; end: number | null; line: Line } | null = null;

function pins(words: ReadWord[], heard: Heard): Line {
  if (kept && kept.words === words && kept.pauses === heard.pauses.length && kept.start === heard.start && kept.end === heard.end) return kept.line;
  const line = pinsOf(words, heard);
  kept = { words, pauses: heard.pauses.length, start: heard.start, end: heard.end, line };
  return line;
}

export type WordNow = {
  /** The word being spoken. */
  index: number;
  /** 0 while the voice is on the word, rising to 1 as it moves to the next. */
  glide: number;
};

/** The word spoken at `seconds` of the piece's audio. */
export function wordAt(words: ReadWord[], heard: Heard, seconds: number): WordNow | null {
  if (words.length === 0) return null;
  const { pins: line, pace } = pins(words, heard);
  let unit: number;
  const lastPin = line[line.length - 1];
  if (seconds <= line[0].time) unit = 0;
  else if (seconds >= lastPin.time) unit = lastPin.unit + (seconds - lastPin.time) / pace;
  else {
    let k = 1;
    while (line[k].time < seconds) k++;
    const a = line[k - 1];
    const b = line[k];
    unit = b.time === a.time ? b.unit : a.unit + ((seconds - a.time) / (b.time - a.time)) * (b.unit - a.unit);
  }
  // The last word at or before the unit.
  let lo = 0;
  let hi = words.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (words[mid].at <= unit) lo = mid;
    else hi = mid - 1;
  }
  const word = words[lo];
  if (lo === words.length - 1) return { index: lo, glide: 0 };
  const next = words[lo + 1].at;
  // The move to the next word: over the word's second half, or, after a
  // pause, just before the next word starts.
  const begin = word.pause > 0 ? next - 1.5 : word.at + word.units * 0.45;
  const glide = Math.max(0, Math.min(1, (unit - begin) / Math.max(0.5, next - begin)));
  return { index: lo, glide };
}

// ── The audio's pauses ─────────────────────────────────────────────────────

/** A sample quieter than this is silence. */
const QUIET = 0.012;
/** Silence this long inside the voice is a pause. */
const PAUSE_SECONDS = 0.22;

/** The voice's start, end, and pauses, found in its samples as they come. */
export class Pauses {
  private n = 0;
  private first = -1;
  private lastLoud = -1;
  private readonly found: { start: number; end: number }[] = [];
  private done = false;

  constructor(private readonly rate: number) {}

  push(samples: Float32Array): void {
    const need = PAUSE_SECONDS * this.rate;
    for (let i = 0; i < samples.length; i++) {
      const loud = samples[i] > QUIET || samples[i] < -QUIET;
      if (loud) {
        const at = this.n + i;
        if (this.first < 0) this.first = at;
        else if (at - this.lastLoud > need) this.found.push({ start: this.lastLoud / this.rate, end: at / this.rate });
        this.lastLoud = at;
      }
    }
    this.n += samples.length;
  }

  /** No more samples come. */
  end(): void {
    this.done = true;
  }

  get heard(): Heard {
    return {
      start: this.first < 0 ? 0 : this.first / this.rate,
      end: this.done ? (this.lastLoud < 0 ? this.n : this.lastLoud + 1) / this.rate : null,
      pauses: this.found,
    };
  }
}
