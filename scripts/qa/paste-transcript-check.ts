// Pasted transcripts by rules (SPEC.md §11): every timed format reads to the
// same lines, and text without times reads as paragraphs.
//   npx tsx scripts/qa/paste-transcript-check.ts
import { readPastedTranscript } from "@/lib/video/paste";

let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` → ${JSON.stringify(got)}`}`);
}

const want = [
  { start: 33, text: "first line" },
  { start: 95, text: "next line" },
  { start: 3725, text: "last line" },
];
const timed: Record<string, string> = {
  "YouTube panel": "0:33\nfirst line\n1:35\nnext line\n1:02:05\nlast line",
  "time then text": "0:33 first line\n1:35 next line\n1:02:05 last line",
  "bracketed": "[00:00:33] first line\n[00:01:35] next line\n[01:02:05] last line",
  "parenthesized": "(0:33) first line\n(1:35) next line\n(1:02:05) last line",
  "dash": "00:33 - first line\n01:35 - next line\n1:02:05 - last line",
  "colon": "00:33: first line\n01:35: next line\n1:02:05: last line",
  "SRT": "1\n00:00:33,000 --> 00:00:35,000\nfirst line\n\n2\n00:01:35,000 --> 00:01:38,000\nnext line\n\n3\n01:02:05,000 --> 01:02:09,000\nlast line",
  "WebVTT": "WEBVTT\n\n00:00:33.000 --> 00:00:35.000\nfirst line\n\n00:01:35.000 --> 00:01:38.000\nnext line\n\n01:02:05.000 --> 01:02:09.000\nlast line",
  "Whisper": "[00:33.000 --> 00:35.000]  first line\n[01:35.000 --> 01:38.000]  next line\n[01:02:05.000 --> 01:02:09.000]  last line",
  "range then text": "0:33 - 0:35 first line\n1:35 - 1:38 next line\n1:02:05 - 1:02:09 last line",
  "name then time": "Lex Fridman 0:33\nfirst line\nSpeaker 2 (1:35)\nnext line\nLex Fridman 1:02:05\nlast line",
  "name, time, text": "Lex [0:33]: first line\nGuest [1:35]: next line\nLex [1:02:05]: last line",
  "Windows line ends": "0:33\r\nfirst line\r\n1:35\r\nnext line\r\n1:02:05\r\nlast line",
  "header before": "Transcript\n\n0:33\nfirst line\n1:35\nnext line\n1:02:05\nlast line",
};
for (const [name, text] of Object.entries(timed)) {
  const read = readPastedTranscript(text);
  const got = read.timed ? read.segments.map((s) => ({ start: s.start, text: s.text })) : read;
  check(name, JSON.stringify(got) === JSON.stringify(want), got);
}

const named = readPastedTranscript(timed["name then time"]);
check(
  "names become speakers",
  named.timed && named.segments[0].speakerName === "Lex Fridman" && named.segments[1].speakerName === "Speaker 2" && named.segments[2].speaker === named.segments[0].speaker,
  named,
);

const plain: Record<string, [string, string[]]> = {
  "two paragraphs": ["Hello there.\n\nSecond paragraph here.", ["Hello there.", "Second paragraph here."]],
  "a time inside the words": [
    "We started the meeting late and it ran on for a while.\n10:30 was the plan, but nobody came until later in the day.\nThen we talked for an hour about the product and the people who use it.",
    [
      "We started the meeting late and it ran on for a while.",
      "10:30 was the plan, but nobody came until later in the day.",
      "Then we talked for an hour about the product and the people who use it.",
    ],
  ],
  "a number opens a line": ["10 people came.\n\n20 left early.", ["10 people came.", "20 left early."]],
  "wrapped lines join": [
    "This is a line of a page that was wrapped at a\nfixed width by the file it came from, and it goes\non. Short end.\nThe next paragraph starts here and runs for a\nwhile too.",
    [
      "This is a line of a page that was wrapped at a fixed width by the file it came from, and it goes on. Short end.",
      "The next paragraph starts here and runs for a while too.",
    ],
  ],
};
for (const [name, [text, paragraphs]] of Object.entries(plain)) {
  const read = readPastedTranscript(text);
  check(name, !read.timed && JSON.stringify(read.paragraphs) === JSON.stringify(paragraphs), read);
}

const long = readPastedTranscript(Array.from({ length: 80 }, (_, i) => `Sentence number ${i} of one long paragraph.`).join(" "));
check("a long paragraph parts at sentences", !long.timed && long.paragraphs.length > 1 && long.paragraphs.every((p) => p.length <= 1400 && /\.$/.test(p)), long);

let threw = false;
try {
  readPastedTranscript("  \n ");
} catch {
  threw = true;
}
check("empty text is refused", threw);

if (failed > 0) {
  console.error(`${failed} failed`);
  process.exit(1);
}
