import { normalizeSegments, type TranscriptSegment } from "@/lib/video/segments";
import { srtCueLine, webVttCueParts, webVttCueText } from "@/lib/video/cue-text";
import { isTtml, ttmlCues } from "@/lib/video/ttml";
import { parseTimeInput } from "@/lib/video/types";

// A pasted transcript (SPEC.md §11): the last rung, and the one that never
// depends on the server's network. The reader copies the transcript YouTube
// shows them — or any timed transcript — and pastes it. Read here:
//   YouTube's transcript panel copy: a time on one line, its text on the next
//   Time and text on one line: "0:33 text", "[0:33] text", "(0:33) text"
//   SRT and WebVTT cues: "00:00:33,000 --> 00:00:34,433" with the text under it
//   A range and text on one line: "[00:33.000 --> 00:38.000] text", "0:33 - 0:38 text"
//   A name before the time: "Lex Fridman 0:33" with the words under it
// A segment without its own end runs to the next segment's start.
// Text without times is a transcript too (readPastedTranscript): its
// paragraphs are stored as they are, matched to no moment of the video.
// A WebVTT file (its first line starts "WEBVTT") is read by the WebVTT
// standard's block rules: a cue is an optional identifier, a timing line, and
// text up to a blank line; NOTE, STYLE, and REGION blocks and cues with broken
// timings are not captions. A TTML file (its root element is <tt>) is read
// by lib/video/ttml.ts: one cue per <p>.
// A WebVTT voice span (<v Name>) names who speaks: the segment's speaker,
// one id per name, and the name the roster starts from. A cue two voices
// share becomes one segment per voice, its time divided where their words
// divide (by characters, as a split line divides it).

const MAX_PASTE_CHARS = 2_000_000;
const DEFAULT_SEGMENT_SECONDS = 4;

// A time in loose text: "0:33", "00:33", "1:02:05", "0:33.5", "00:00:33,000".
// It always has a colon: a bare number ("33", "2024") is a word of the text.
const TIME = String.raw`\d{1,3}:[0-5]\d(?::[0-5]\d)?(?:[.,]\d{1,3})?`;
const OPEN = String.raw`[\[(<]?`;
const CLOSE = String.raw`[\])>]?`;
// "0:33", "[00:00:33]", "(0:33)".
const TIME_ONLY = new RegExp(`^${OPEN}(${TIME})${CLOSE}$`);
// "0:33 text", "[0:33] text", "00:33 - text", "0:33: text", "0:33 | text".
const TIME_THEN_TEXT = new RegExp(`^${OPEN}(${TIME})${CLOSE}[\\s\\-–—:|]+(\\S.*)$`);
// A range: "00:00:33,000 --> 00:00:34,433", "[00:33.000 --> 00:38.000] text",
// "0:33 - 0:38 text". The words after it, when the line has any.
const CUE_RANGE = new RegExp(`^${OPEN}(${TIME})\\s*(?:-->|->|–|—|-|to)\\s*(${TIME})${CLOSE}[\\s:|]*(.*)$`);
// A name before the time: "Lex Fridman 0:33", "Speaker 1 (00:33)", "Lex [0:33]:".
// The name has a letter and is short; the words are on the lines under it,
// or after a colon on the same line.
const NAME_THEN_TIME = new RegExp(`^(\\S.{0,48}?)[\\s,:|\\-–—]+${OPEN}(${TIME})${CLOSE}(?::\\s*(\\S.*))?$`);

// A name: at most four words, each opening with a capital, a digit, or a
// letter of a script without case ("Speaker 1", "Lex Fridman", "主持人").
// "We met at 10:30" is a sentence, not a name and its time.
function isName(raw: string): boolean {
  const words = raw.replace(/[\s,:|\-–—]+$/, "").split(/\s+/);
  return (
    words.length <= 4 &&
    /\p{L}/u.test(raw) &&
    words.every((w) => /^[\p{Lu}\p{Lo}\p{N}]/u.test(w))
  );
}

function seconds(raw: string): number | null {
  return parseTimeInput(raw.replace(",", "."));
}

// cue: opened by a "-->" range line (an SRT or WebVTT cue), so its lines are
// cue text with markup. voice: the name a WebVTT voice span gives, or the
// name written before the time.
type Open = { start: number; end: number | null; text: string[]; cue?: boolean; voice?: string };

/** What pasted text is (SPEC.md §11): lines with times, or words alone. */
export type PastedTranscript =
  | { timed: true; segments: TranscriptSegment[] }
  | { timed: false; paragraphs: string[] };

/** Pasted text read as a transcript, by rules alone. With times, the timed
    segments; without, the text's paragraphs as they are. Throws with a plain
    reason when the text is empty or too long. */
export function readPastedTranscript(text: string): PastedTranscript {
  if (text.length > MAX_PASTE_CHARS) throw new Error("the pasted text is too long");
  const file = isTtml(text) || WEBVTT_SIGNATURE.test(text);
  const loose = file ? null : looseCues(text);
  if (loose && !loose.timed) {
    const paragraphs = plainParagraphs(text);
    if (paragraphs.length === 0) throw new Error("the pasted text has no words");
    return { timed: false, paragraphs };
  }
  const opens: Open[] = isTtml(text)
    ? ttmlCues(text).map((c) => ({ start: c.start, end: c.end, text: [c.text] }))
    : WEBVTT_SIGNATURE.test(text)
      ? webVttCues(text)
      : loose!.opens;
  const timed = opens.filter((o) => o.text.length > 0);
  if (timed.length === 0) throw new Error("the pasted text has times but no words");
  // One id per voice name, in the order the voices first speak. A name
  // with no letter in it (<v 0>) is an id, not a name.
  const ids = new Map<string, string>();
  const segments = timed.map((o, i): TranscriptSegment => {
    const next = timed[i + 1]?.start;
    const end =
      o.end ?? (next !== undefined && next > o.start ? next : o.start + DEFAULT_SEGMENT_SECONDS);
    const segment: TranscriptSegment = { start: o.start, end, text: o.text.join(" ") };
    if (o.voice !== undefined) {
      if (!ids.has(o.voice)) ids.set(o.voice, `S${ids.size + 1}`);
      segment.speaker = ids.get(o.voice);
      if (/\p{L}/u.test(o.voice)) segment.speakerName = o.voice;
    }
    return segment;
  });
  return { timed: true, segments: normalizeSegments(segments) };
}

/** Timed segments out of pasted text. Throws with a plain reason when the
    text is empty, too long, or carries no times. */
export function parsePastedTranscript(text: string): TranscriptSegment[] {
  const read = readPastedTranscript(text);
  if (!read.timed) throw new Error("the pasted text has no times");
  return read.segments;
}

// Any timed text: a time opens a segment and the lines under it are its text.
// timed: the text is a timed transcript. One time in a page of words is a
// word of the text ("at 10:30 we met"), not a transcript's time: the text is
// timed when a range line opens a cue, or when the times cover the text —
// at least two of them, most of them in rising order, and most of the words
// under one.
function looseCues(text: string): { opens: Open[]; timed: boolean } {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim());
  const opens: Open[] = [];
  let open: Open | null = null;
  let before = 0; // letters before the first time
  let ranges = 0;
  const close = () => {
    if (open) opens.push(open);
    open = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === "" || line === "WEBVTT") continue;
    // An SRT cue number is the line before a range; the range carries the time.
    if (/^\d+$/.test(line) && lines[i + 1] !== undefined && CUE_RANGE.test(lines[i + 1])) continue;
    const range = CUE_RANGE.exec(line);
    if (range) {
      const start = seconds(range[1]);
      const end = seconds(range[2]);
      if (start !== null) {
        close();
        // An arrow is a caption file's; a dash may be a text's own ("9:00 - 9:30").
        if (line.includes("->")) ranges += 1;
        const words = range[3] ? srtCueLine(range[3]) : "";
        open = { start, end: end !== null && end > start ? end : null, text: words ? [words] : [], cue: true };
        continue;
      }
    }
    const alone = TIME_ONLY.exec(line);
    if (alone) {
      const start = seconds(alone[1]);
      if (start !== null) {
        close();
        open = { start, end: null, text: [] };
        continue;
      }
    }
    const inline = TIME_THEN_TEXT.exec(line);
    if (inline) {
      const start = seconds(inline[1]);
      if (start !== null) {
        close();
        open = { start, end: null, text: [inline[2]] };
        continue;
      }
    }
    const named = NAME_THEN_TIME.exec(line);
    if (named && isName(named[1])) {
      const start = seconds(named[2]);
      if (start !== null) {
        close();
        open = { start, end: null, text: named[3] ? [named[3]] : [], voice: named[1].replace(/[\s,:|\-–—]+$/, "") };
        continue;
      }
    }
    if (open) {
      const words = open.cue ? srtCueLine(line) : line;
      if (words !== "") open.text.push(words);
    } else {
      before += line.length;
    }
  }
  close();
  const worded = opens.filter((o) => o.text.length > 0);
  if (worded.length === 0) return { opens, timed: opens.length > 0 && before === 0 };
  if (ranges > 0) return { opens, timed: true };
  const under = worded.reduce((n, o) => n + o.text.join(" ").length, 0);
  let rising = 0;
  for (let i = 1; i < worded.length; i++) if (worded[i].start >= worded[i - 1].start) rising += 1;
  const ordered = worded.length === 1 || rising >= (worded.length - 1) * 0.8;
  const covered = under >= before;
  return { opens, timed: ordered && covered && (worded.length >= 2 || before === 0) };
}

// Text without times, as paragraphs. A blank line parts paragraphs. Inside
// a run of lines, text whose lines are all short was wrapped by its source
// (a PDF, a terminal): a line joins the next one unless it ends a sentence
// short of the full width. Text with a long line has one paragraph per line.
const WRAPPED_MAX = 200;
const PARAGRAPH_MAX = 1400;

function plainParagraphs(text: string): string[] {
  const chunks = text
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((chunk) => chunk.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l !== ""))
    .filter((chunk) => chunk.length > 0);
  const paragraphs: string[] = [];
  for (const lines of chunks) {
    const widest = Math.max(...lines.map((l) => l.length));
    if (widest > WRAPPED_MAX || lines.length === 1) {
      paragraphs.push(...lines);
      continue;
    }
    let open = "";
    for (const line of lines) {
      open = open === "" ? line : `${open} ${line}`;
      const ends = /[.!?。！？…:：”"')\]]$/.test(line);
      if ((ends && line.length < widest * 0.85) || line.length < widest * 0.5) {
        paragraphs.push(open);
        open = "";
      }
    }
    if (open !== "") paragraphs.push(open);
  }
  return paragraphs.flatMap(capped);
}

// A paragraph over the cap parts after a sentence, so every tool reads a
// block of a paragraph's size.
function capped(paragraph: string): string[] {
  if (paragraph.length <= PARAGRAPH_MAX) return [paragraph];
  const sentences = paragraph.match(/[^.!?。！？]+[.!?。！？]+["”')\]]*\s*|[^.!?。！？]+$/g) ?? [paragraph];
  const parts: string[] = [];
  let open = "";
  for (const sentence of sentences) {
    if (open !== "" && open.length + sentence.length > PARAGRAPH_MAX) {
      parts.push(open.trim());
      open = "";
    }
    open += sentence;
  }
  if (open.trim() !== "") parts.push(open.trim());
  return parts;
}

const WEBVTT_SIGNATURE = /^\uFEFF?WEBVTT(?:[ \t\n\r]|$)/;
// A timestamp tag inside cue text: <00:00:01.490>.
const INLINE_TIME = /<(?:\d+:)?\d{2}:\d{2}\.\d{3}>/;

// The cues of a WebVTT file, by the standard's parser: blocks part at blank
// lines; a block whose first line, or whose second line after an identifier,
// holds "-->" is a cue, and its text runs to a blank line or to the next line
// that holds "-->". The header block and every other block are dropped.
function webVttCues(text: string): Open[] {
  const lines = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const cues: Open[] = [];
  let at = 1;
  // One block from `at`. In the header, a line with "-->" ends the block and
  // starts the next one.
  const block = (header: boolean) => {
    let count = 0;
    let arrow = false;
    let cue: Open | null = null;
    const buffer: string[] = [];
    while (at < lines.length) {
      const line = lines[at];
      at += 1;
      count += 1;
      if (line.includes("-->")) {
        if (!header && (count === 1 || (count === 2 && !arrow))) {
          arrow = true;
          const timing = webVttTiming(line);
          cue = timing ? { ...timing, text: [] } : null;
          buffer.length = 0;
          continue;
        }
        at -= 1;
        break;
      }
      if (line === "") break;
      buffer.push(line.trim());
    }
    if (cue) blocks.push({ start: cue.start, end: cue.end, lines: [...buffer] });
  };
  const blocks: { start: number; end: number | null; lines: string[] }[] = [];
  if (at < lines.length && lines[at] !== "") block(true);
  while (at < lines.length) {
    if (lines[at] === "") at += 1;
    else block(false);
  }
  // YouTube's automatic captions roll: each cue shows the line before it
  // again above its new words, and times each new word inline. In a file
  // with inline times, a cue's first line that repeats the last line of the
  // cue before is not new words.
  const rolling = blocks.some((b) => b.lines.some((l) => INLINE_TIME.test(l)));
  let before: string | null = null;
  for (const b of blocks) {
    if (!rolling) {
      const parts = webVttCueParts(b.lines.join("\n"));
      if (parts.length <= 1) {
        cues.push({ start: b.start, end: b.end, text: parts.map((p) => p.text), voice: parts[0]?.voice });
        continue;
      }
      const chars = parts.reduce((n, p) => n + p.text.length, 0);
      const span = b.end === null ? 0 : b.end - b.start;
      let before = 0;
      for (const part of parts) {
        const start = b.start + (span * before) / chars;
        before += part.text.length;
        const end = b.end === null ? null : b.start + (span * before) / chars;
        cues.push({ start, end, text: [part.text], voice: part.voice });
      }
      continue;
    }
    const shown = b.lines.map(webVttCueText).filter((l) => l !== "");
    const fresh = shown.length > 0 && shown[0] === before ? shown.slice(1) : shown;
    if (shown.length > 0) before = shown[shown.length - 1];
    cues.push({ start: b.start, end: b.end, text: fresh });
  }
  return cues;
}

// [hh:]mm:ss.ttt: hours any number of digits, minutes and seconds two,
// milliseconds three. Two parts are minutes and seconds unless the first is
// not two digits or is over 59; then three parts are needed.
const WEBVTT_TIME = /(\d+):(\d{2})(?!\d)(?::(\d{2})(?!\d))?\.(\d{3})(?!\d)/y;

function webVttTime(line: string, at: number): { seconds: number; at: number } | null {
  WEBVTT_TIME.lastIndex = at;
  const m = WEBVTT_TIME.exec(line);
  if (!m) return null;
  const hours = m[3] !== undefined;
  if (!hours && (m[1].length !== 2 || Number(m[1]) > 59)) return null;
  const [h, min, sec] = hours ? [m[1], m[2], m[3]] : ["0", m[1], m[2]];
  if (Number(min) > 59 || Number(sec) > 59) return null;
  return { seconds: Number(h) * 3600 + Number(min) * 60 + Number(sec) + Number(m[4]) / 1000, at: WEBVTT_TIME.lastIndex };
}

// "00:01.000 --> 00:02.500 settings". Null when either time is broken.
function webVttTiming(line: string): { start: number; end: number | null } | null {
  const skip = (i: number) => {
    while (line[i] === " " || line[i] === "\t") i += 1;
    return i;
  };
  const start = webVttTime(line, skip(0));
  if (!start) return null;
  const arrow = skip(start.at);
  if (!line.startsWith("-->", arrow)) return null;
  const end = webVttTime(line, skip(arrow + 3));
  if (!end) return null;
  return { start: start.seconds, end: end.seconds > start.seconds ? end.seconds : null };
}
