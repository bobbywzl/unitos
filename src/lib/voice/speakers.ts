import type { VoiceChoice } from "@/lib/voice/choice";

// Speaker voices (SPEC.md §6, Voice): in a document that is a conversation —
// an interview, a podcast's transcript, a panel — Read aloud reads each
// speaker in a voice of their own, so the listener hears who speaks. The
// words outside the conversation keep the voice picked in Settings.
//
// Who speaks a block comes from the document's own labels where it has them
// ("Lex Fridman: …", a name on a line of its own before the words): this
// file, no model call. A conversation with no labels takes one call of the
// cheapest model, once per document (lib/voice/speaker-voices.ts).
//
// This file runs in the browser and on the server.

export type Gender = VoiceChoice;

/** One speaker of a document. gender: null when the name does not say. */
export type DocumentSpeaker = { name: string; gender: Gender | null };

/** Who speaks each block: `blocks[blockId]` is [the speaker's index, the
    length of the label the block's words start with (0 = no label)]. A
    block that is not in `blocks` is read in the voice picked in Settings.
    The label's length counts in the block's words as they are read: every
    run of white space one space, trimmed. */
export type SpeakerVoices = { speakers: DocumentSpeaker[]; blocks: Record<string, [number, number]> };

export const NO_SPEAKERS: SpeakerVoices = { speakers: [], blocks: {} };

/** At most this many speakers: a document with more is not read in voices. */
export const MAX_SPEAKERS = 12;

type TextBlock = { id: string; type: string; text: string };

/** The blocks Read aloud reads (read-aloud.tsx READ_TYPES). */
const READ_TYPES = new Set(["PARAGRAPH", "HEADING", "LIST"]);

const TIME = String.raw`[\[(]?\d{1,2}:\d{2}(?::\d{2})?[\])]?`;
// "Lex Fridman: …", "LEX FRIDMAN (00:01:02): …", "[00:12] Lex: …", "问：…".
const INLINE = new RegExp(String.raw`^(?:${TIME}\s*[-–—]?\s*)?([^:：]{1,40}?)\s*(?:${TIME})?\s*[:：]\s*(?=\S)`, "u");
// A name on a line of its own: "Lex Fridman", "Lex Fridman 00:01:02", "Lex:".
const ALONE = new RegExp(String.raw`^(?:${TIME}\s*[-–—]?\s*)?([^:：]{1,40}?)\s*(${TIME})?\s*([:：])?$`, "u");

// Words that start a line the way a name does and name no speaker.
const NOT_A_NAME = new Set(
  (
    "note notes example examples update updated warning tip tips source sources figure table step chapter part " +
    "summary pros cons correction disclaimer definition result results conclusion problem solution input output " +
    "date location time key takeaway takeaways tldr tl;dr caption credit photo image video read related see also " +
    "editor editors edit ps p.s. nb fact facts answer question remember important caution todo abstract keywords " +
    "background method methods objective aim goal goals context overview title author by from to subject re " +
    "contact email phone address website price cost total rating verdict bottom line option case scenario " +
    "exercise lesson rule tags topics category published posted http https 注 注意 例 例如 提示 来源 图 表 摘要 结论 总结"
  ).split(" "),
);
// Name particles that stay lowercase: "Ludwig van Beethoven".
const PARTICLES = new Set(["de", "del", "della", "der", "van", "von", "da", "di", "la", "le", "bin", "ibn", "al", "el", "of", "the", "and", "&"]);

/** `text` reads as a speaker's name: "Lex Fridman", "HOST", "Q", "Dr. Kim",
    "Speaker 2", "主持人". */
function isName(text: string): boolean {
  const name = text.trim();
  if (!name || name.length > 40) return false;
  if (/[,;!?"“”()[\]{}/\\<>=+*@#%|]/u.test(name)) return false;
  const words = name.split(" ");
  if (words.length > 5) return false;
  if (NOT_A_NAME.has(words[0].toLowerCase().replace(/[.']+$/, "")) || NOT_A_NAME.has(name.toLowerCase())) return false;
  if (/^[\p{Script=Han}·]+$/u.test(name)) return name.length <= 10;
  for (const [i, word] of words.entries()) {
    // A stop ends a title or an initial ("Dr.", "J."), never a longer word.
    if (word.includes(".") && !/^\p{L}{1,4}\.$/u.test(word) && !/^(?:\p{Lu}\.)+$/u.test(word)) return false;
    if (/^\p{Lu}/u.test(word)) continue;
    if (i > 0 && (PARTICLES.has(word) || /^\d{1,2}$/.test(word))) continue;
    return false;
  }
  return true;
}

/** A block's words as they are read: every run of white space one space. */
export function readText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

type Label = { key: string; name: string; length: number; alone: boolean; firm: boolean };

function labelOf(block: TextBlock): Label | null {
  if (block.type !== "PARAGRAPH" && block.type !== "HEADING") return null;
  const text = readText(block.text);
  if (text.length <= 60) {
    const alone = ALONE.exec(text);
    if (alone && isName(alone[1])) {
      const name = alone[1].trim();
      // A name alone with no colon and no time is firm only with two words:
      // "Lex Fridman", not "Ingredients".
      const firm = Boolean(alone[2] || alone[3]) || name.includes(" ") || /^\p{Script=Han}/u.test(name);
      return { key: name.toLowerCase(), name, length: text.length, alone: true, firm };
    }
  }
  if (block.type !== "PARAGRAPH") return null;
  const inline = INLINE.exec(text);
  if (!inline || !isName(inline[1])) return null;
  const name = inline[1].trim();
  return { key: name.toLowerCase(), name, length: inline[0].length, alone: false, firm: true };
}

/** The speakers the document's own labels name, and the blocks each speaks;
    null when the document has no such labels. A label counts when its name
    labels two blocks or more; a document has labels when two names or more
    count and the labels are a fair share of its blocks. A block with no
    label after a labeled one is the same speaker's, until a heading. */
export function labeledSpeakers(blocks: TextBlock[]): { names: string[]; blocks: Record<string, [number, number]> } | null {
  const read = blocks.filter((b) => READ_TYPES.has(b.type) && b.text.trim());
  const labels = read.map(labelOf);
  const counts = new Map<string, number>();
  for (const label of labels) if (label?.firm) counts.set(label.key, (counts.get(label.key) ?? 0) + 1);
  const counted = (label: Label | null): label is Label => label !== null && label.firm && (counts.get(label.key) ?? 0) >= 2;
  const names: string[] = [];
  const index = new Map<string, number>();
  let labeled = 0;
  let first = -1;
  let last = -1;
  for (const [i, label] of labels.entries()) {
    if (!counted(label)) continue;
    labeled++;
    if (first < 0) first = i;
    last = i;
    if (!index.has(label.key)) {
      index.set(label.key, names.length);
      names.push(label.name);
    }
  }
  if (names.length < 2 || names.length > MAX_SPEAKERS || labeled < 4) return null;
  // Labels here and there in a long text ("Note: …" twice) are no conversation.
  if (labeled / (last - first + 1) < 0.15) return null;

  const out: Record<string, [number, number]> = {};
  let current: number | null = null;
  for (const [i, block] of read.entries()) {
    const label = labels[i];
    if (counted(label)) {
      current = index.get(label.key) ?? null;
      if (current !== null) out[block.id] = [current, label.length];
    } else if (block.type === "HEADING") {
      current = null;
    } else if (current !== null) {
      out[block.id] = [current, 0];
    }
  }
  return { names, blocks: out };
}

const CONVERSATION_TITLE =
  /\b(?:interview(?:s|ed)?|podcast|transcript|conversation|q\s?(?:&|and)\s?a|fireside|debate|panel|roundtable|talks? (?:with|to)|ep(?:isode)?\.? ?#?\d+)\b|访谈|專訪|专访|对话|對話|对谈|播客|问答|采访|实录/iu;

/** The document may be a conversation with no labels: its title says so, or
    many of its paragraphs are questions. Worth the one model call that
    finds the speakers. */
export function conversationLikely(title: string, blocks: TextBlock[]): boolean {
  const paragraphs = blocks.filter((b) => b.type === "PARAGRAPH" && b.text.trim());
  if (paragraphs.length < 6) return false;
  if (CONVERSATION_TITLE.test(title)) return true;
  const questions = paragraphs.filter((b) => /[?？]["”’)]?$/.test(b.text.trim())).length;
  return questions >= 6 && questions / paragraphs.length >= 0.25;
}

/** Read aloud should ask for this document's speaker voices. */
export function speakersLikely(title: string, blocks: TextBlock[]): boolean {
  return labeledSpeakers(blocks) !== null || conversationLikely(title, blocks);
}

/** One speaker's voice: the n-th voice of a gender, counted from 0. */
export type SpeakerVoice = { gender: Gender; n: number };

/** A voice per speaker. A speaker whose gender the name does not say takes
    the gender fewer of the speakers have, so two speakers share a gender
    only when they must; with as many of each, the gender the voice picked
    in Settings is not. */
export function voicesOf(speakers: DocumentSpeaker[], narrator: VoiceChoice): SpeakerVoice[] {
  const count: Record<Gender, number> = { female: 0, male: 0 };
  for (const speaker of speakers) if (speaker.gender) count[speaker.gender]++;
  const genders = speakers.map((speaker): Gender => {
    if (speaker.gender) return speaker.gender;
    const gender: Gender =
      count.female === count.male ? (narrator === "female" ? "male" : "female") : count.female < count.male ? "female" : "male";
    count[gender]++;
    return gender;
  });
  const used: Record<Gender, number> = { female: 0, male: 0 };
  return genders.map((gender) => ({ gender, n: used[gender]++ }));
}

/** What is read of a block: who speaks it and its words. A speaker's label
    is read the first time the speaker speaks in this reading, as the name
    alone ("Lex Fridman: …"), and not again: the voice says who speaks.
    `introduced` holds the speakers already read. "" = nothing to read. */
export function spokenAs(
  blockId: string,
  text: string,
  voices: SpeakerVoices | null,
  introduced: Set<number>,
): { speaker: number | null; text: string } {
  const entry = voices?.blocks[blockId];
  const speaker = entry ? voices.speakers[entry[0]] : undefined;
  if (!entry || !speaker) return { speaker: null, text };
  const [index, label] = entry;
  if (label === 0) return { speaker: index, text };
  const rest = text.slice(label).trim();
  if (introduced.has(index)) return { speaker: index, text: rest };
  introduced.add(index);
  return { speaker: index, text: rest ? `${speaker.name}: ${rest}` : `${speaker.name}.` };
}
