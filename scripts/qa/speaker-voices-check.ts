// Speaker voices (SPEC.md §6, lib/voice/speakers.ts): the labels a document
// names its speakers with, the voice each speaker gets, and what is read.
//
//   npx tsx scripts/qa/speaker-voices-check.ts
//
// No call leaves this machine.
import { liveVoiceFor } from "@/lib/voice/choice";
import { edgeVoiceFor } from "@/lib/voice/edge";
import { conversationLikely, labeledSpeakers, spokenAs, voicesOf, type SpeakerVoices } from "@/lib/voice/speakers";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

type B = { id: string; type: string; text: string };
const doc = (rows: (string | [string, string])[]): B[] =>
  rows.map((row, i) => (typeof row === "string" ? { id: `b${i}`, type: "PARAGRAPH", text: row } : { id: `b${i}`, type: row[0], text: row[1] }));

const inline = doc([
  ["HEADING", "Lex Fridman Podcast #400"],
  "The following is a conversation with Jane Goodall.",
  "Lex Fridman: What did the chimpanzees teach you?",
  "Jane Goodall: Patience. It took months before they let me near.",
  "And then one day David Greybeard took a nut from my hand.",
  "Lex Fridman: How did that feel?",
  "Jane Goodall: Like a door had opened.",
  ["HEADING", "About the guest"],
  "Jane Goodall is a primatologist.",
]);
const a = labeledSpeakers(inline);
check("inline labels: two speakers, in order", a?.names.join("|") === "Lex Fridman|Jane Goodall", a?.names.join("|"));
check("the words before the first label are no speaker's", a !== null && !("b0" in a.blocks) && !("b1" in a.blocks));
check("a labeled block is its speaker's, with the label's length", a?.blocks.b2?.[0] === 0 && a.blocks.b2[1] === "Lex Fridman: ".length);
check("a block with no label after a labeled one is the same speaker's", a?.blocks.b4?.[0] === 1 && a.blocks.b4[1] === 0);
check("a heading ends the speaker", a !== null && !("b7" in a.blocks) && !("b8" in a.blocks));

const alone = doc([
  "Transcript",
  ["HEADING", "TYLER COWEN"],
  "What is your most contrarian view?",
  ["HEADING", "PATRICK COLLISON"],
  "That progress is not inevitable.",
  "It has to be built.",
  ["HEADING", "TYLER COWEN"],
  "Built by whom?",
  ["HEADING", "PATRICK COLLISON"],
  "By people who expect it.",
]);
const b = labeledSpeakers(alone);
check("names on lines of their own: two speakers", b?.names.join("|") === "TYLER COWEN|PATRICK COLLISON", b?.names.join("|"));
check("the name's block is all label", b?.blocks.b1?.[1] === "TYLER COWEN".length);
check("the blocks under a name are its speaker's", b?.blocks.b4?.[0] === 1 && b.blocks.b5?.[0] === 1 && b.blocks.b7?.[0] === 0);

const timed = doc([
  "Speaker 1 (00:00): Welcome back to the show.",
  "Speaker 2 (00:04): Thanks for having me.",
  "Speaker 1 (00:07): Let's start with the news.",
  "Speaker 2 (00:11): Sure.",
]);
check("labels with a time", labeledSpeakers(timed)?.names.join("|") === "Speaker 1|Speaker 2");

const zh = doc(["主持人：欢迎来到节目。", "李明：谢谢邀请。", "主持人：我们先聊聊新书。", "李明：好的。"]);
check("Chinese labels", labeledSpeakers(zh)?.names.join("|") === "主持人|李明");

const qa = doc(["Q: Why now?", "A: Because the cost fell.", "Q: By how much?", "A: Ten times."]);
check("Q and A", labeledSpeakers(qa)?.names.join("|") === "Q|A");

const article = doc([
  "Note: this guide is for version 2.",
  "Install the package first, then open the settings.",
  "Example: a list of three items.",
  "The list renders top to bottom.",
  "Note: the order can change.",
  "Example: a list of ten items.",
  ...Array.from({ length: 30 }, (_, i) => `Paragraph ${i} of the guide says one more thing.`),
  "Note: the last one.",
]);
check("an article with Note: and Example: has no speakers", labeledSpeakers(article) === null);
check("an essay with colons in its sentences has no speakers", labeledSpeakers(doc(["The point is this: it works.", "And another thing: it lasts.", "The point is this: it works.", "In short: yes."])) === null);
check("one label once is no speaker", labeledSpeakers(doc(["Lex Fridman: Hi.", "Jane Goodall: Hello.", "They talked for an hour.", "It was good."])) === null);

const plain = doc(Array.from({ length: 8 }, (_, i) => `Paragraph ${i}.`));
check("a title that says interview may be a conversation", conversationLikely("An interview with Jane Goodall", plain));
check("a plain title is not", !conversationLikely("How chimpanzees use tools", plain));
check("many questions may be a conversation", conversationLikely("Jane Goodall", doc(Array.from({ length: 12 }, (_, i) => (i % 2 ? "An answer." : "A question?")))));

const voices = voicesOf(
  [
    { name: "A", gender: "male" },
    { name: "B", gender: "female" },
    { name: "C", gender: "male" },
    { name: "D", gender: null },
    { name: "E", gender: null },
  ],
  "female",
);
check("each speaker the next voice of their gender", voices.map((v) => `${v.gender[0]}${v.n}`).join(" ") === "m0 f0 m1 f1 m2", voices.map((v) => `${v.gender[0]}${v.n}`).join(" "));
check("no gender beside a woman: a man's voice", voicesOf([{ name: "Interviewer", gender: null }, { name: "Ada", gender: "female" }], "male").map((v) => v.gender).join(" ") === "male female");
check("no gender, first speaker: the gender Settings is not", voicesOf([{ name: "Q", gender: null }, { name: "A", gender: null }], "female").map((v) => v.gender).join(" ") === "male female");
const live = voices.map((v) => liveVoiceFor("female", v));
check("every speaker a voice of their own, none Kore or Puck", new Set(live).size === 5 && !live.includes("Kore") && !live.includes("Puck"), live.join(" "));
check("no speaker: the voice picked in Settings", liveVoiceFor("female") === "Kore" && liveVoiceFor("male") === "Puck");
check("the Edge voice differs per speaker too", edgeVoiceFor("Hi", "female", { gender: "female", n: 0 }) !== edgeVoiceFor("Hi", "female") && edgeVoiceFor("你好", "male", { gender: "male", n: 0 }) !== edgeVoiceFor("你好", "male"));

const sv: SpeakerVoices = { speakers: a!.names.map((name) => ({ name, gender: null })), blocks: a!.blocks };
const seen = new Set<number>();
const first = spokenAs("b2", inline[2].text, sv, seen);
const again = spokenAs("b5", inline[5].text, sv, seen);
check("a speaker's label is read the first time", first.speaker === 0 && first.text === "Lex Fridman: What did the chimpanzees teach you?", first.text);
check("and not again", again.speaker === 0 && again.text === "How did that feel?", again.text);
check("a block with no speaker is read as it is", spokenAs("b1", inline[1].text, sv, seen).speaker === null);
const sb: SpeakerVoices = { speakers: b!.names.map((name) => ({ name, gender: null })), blocks: b!.blocks };
const seenB = new Set<number>();
check("a name alone is read once, then skipped", spokenAs("b1", "TYLER COWEN", sb, seenB).text === "TYLER COWEN." && spokenAs("b6", "TYLER COWEN", sb, seenB).text === "");

console.log(failed === 0 ? "\nall passed" : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
