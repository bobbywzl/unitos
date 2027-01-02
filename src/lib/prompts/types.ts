import type { Lang } from "@/lib/i18n/config";
import type { FormalizeFormat, SummaryDepth } from "@/lib/types";

// Context passed to every prompt template. Templates are one file per DerivationType,
// each exporting a single function (ctx) => string (CLAUDE.md).
// The reader's context comes from the Context tab: stored as ReaderProfile globally,
// as notebook.profile when a work overrides it. Any field may be empty.
export type ReaderProfileCtx = {
  background: string;
  purpose: string;
  application: string;
} | null;

export type PromptCtx = {
  profile: ReaderProfileCtx;
  // The reader's UI language. Assistant-voice output (explanations, captions,
  // summaries) is written in it; content rewrites (SIMPLIFY, FORMALIZE) keep
  // the content's language instead, and an answer to words the reader typed
  // follows those words' language (typedLanguage).
  lang: Lang;
  documentTitle: string;
  // Anchored selection with surrounding context (±2 blocks), for selection-level derivations.
  anchoredText: string;
  contextBefore: string;
  contextAfter: string;
  // Section skeleton of the notebook.
  sectionSkeleton: { id: string; title: string; parentTitle: string | null }[];
  // The reader's question, for DISTILL.
  question?: string;
  // Summary depth, for SUMMARIZE.
  depth?: SummaryDepth;
  // VISUALIZE (SPEC.md §20): the reader was told the picture may not be
  // accurate and confirmed. The model draws its best picture anyway.
  confirmed?: boolean;
  // Set when EXPLAIN targets a figure block: the model deciphers the visual.
  // kind image: the image is attached to the message. kind svg: the chart's SVG
  // source is in svgSource. kind video: the model only has caption and context.
  figure?: {
    kind: "image" | "svg" | "video" | "figure";
    caption: string;
    svgSource?: string;
    // The attached image is the PDF page the figure sits on, not the figure alone.
    page?: boolean;
  };
  // Set when EXPLAIN targets a moment of a video or audio document (SPEC.md
  // §11). hasFrame: the paused frame is attached to the message; hasRegion:
  // the reader circled a spot and the frame is cropped toward it.
  // previewFrame: the attached frame is a small storyboard preview, not a
  // full-resolution capture. frameDescription: a vision model watched the same
  // clip at full resolution and this is what it saw. audio: an audio document
  // — no frame exists; the transcript is everything.
  video?: {
    timeRange: string; // "0:12–0:31"
    transcriptExcerpt: string; // transcript at that range; "" = none
    hasFrame: boolean;
    hasRegion: boolean;
    previewFrame?: boolean;
    frameDescription?: string;
    audio?: boolean;
  };
  // Set when EXPLAIN targets a highlighted spot on a handwritten page (SPEC.md
  // §16): Highlight & ask. The page image is attached; hasCrop: the highlighted part
  // is attached too, enlarged. question: what the reader typed; absent = explain.
  // original: a page of a PDF import's Original view (§30), not a handwritten page.
  page?: { number: number; hasCrop: boolean; question?: string; original?: boolean; image?: boolean; words?: string };
  // Set when EXPLAIN targets a text selection with figures near it: the
  // lines that name each attached image (nearbyFigures, lib/derive/figure.ts).
  nearbyFigures?: string[];
  // The search, for FIND.
  query?: string;
  // The destination shape, for FORMALIZE: a formal article for publishing, or
  // personal bullet-point notes.
  format?: FormalizeFormat;
  // Set for COMPARE: the two documents, both rendered above under their ids.
  compare?: { first: { id: string; title: string }; second: { id: string; title: string } };
  // Set when ANALYZE targets a TABLE block: the table's markup is in html;
  // hasImage: the table's rendered page region is attached as well.
  table?: { html: string; hasImage: boolean };
  // Set for ANALYZE: whether corpus context follows the document (the
  // reader's other documents, notes, and annotations), so the prompt asks
  // for links to it only when it is there.
  corpus?: boolean;
  // The model can search the web (SPEC.md §7): EXPLAIN, ANALYZE, and ASK
  // carry WEB_LINES when it is set.
  web?: boolean;
};

// The word-choice rule (SPEC.md §4): which words an AI output uses. A hard
// word saves the writer words and costs the reader the time to work it out,
// so the rule counts the reader's effort, not the writer's: the wording that
// carries the whole meaning for the least reading effort wins. This is the
// trade-off psycholinguistics models as utility = what the words tell the
// listener, minus the cost of the words (the Rational Speech Act model,
// Frank & Goodman 2012; relevance theory's effect against processing effort,
// Sperber & Wilson 1986), with the cost taken on the reader's side: a common
// word is recognized faster than a rare one (the word frequency effect), and
// an unknown word stops the reading. The rule is a ladder the model goes down
// for each idea: one everyday word, a few everyday words, then the term with
// its meaning. Repeated exact wording across templates (CLAUDE.md rule 7).
export const WORD_RULE = [
  "Word choice: for each idea, choose the wording that costs this reader the least effort to get the whole meaning. Effort is the time to read the words plus the time to work out a word the reader does not know. A word the reader does not know costs more than several words the reader knows.",
  "Go down these steps for each idea and stop at the first step that carries the whole meaning.",
  "Step 1: one everyday word, a word a 12-year-old uses.",
  "Step 2: a few everyday words, six at the most.",
  "Step 3: the term itself, with its meaning in a few everyday words in the sentence where it first appears. After that, the term alone, and the same term every time.",
  "Take step 3 only when step 1 and step 2 lose part of the meaning, or when the answer needs the idea three times or more. A term the answer needs once or twice is never named: its everyday words stand in its place, with no meaning in brackets after them.",
  "A term stands with no meaning given only when the reader already has it: the reader's own message uses it, or the reader context names its field as the reader's own.",
  "When the reader's message asks about a thing the document names, the document's name for it is kept, with its meaning the first time: the reader needs the name to find the thing in the document.",
  "Never a harder word where an easier word says the same (\"use\", never \"utilize\"; \"about\", never \"approximately\"; \"cause\", never \"precipitate\"; \"show\", never \"demonstrate\"). Never more words where fewer say the same (\"because\", never \"due to the fact that\"). Never a second name for a thing already named. Never an abstract noun where a verb says it (\"prices rose\", never \"an increase in prices occurred\").",
  "Before you answer, read each word of the answer: a word that a shorter or more common word can replace with no loss of meaning is replaced, and a word that carries no meaning is deleted. The steps never make an answer longer than its length rule allows: a meaning given costs words, so name fewer terms.",
].join(" ");

/** WORD_RULE for a short field of a JSON answer (a caption, a reason, a
    point, a reply of a few sentences), where the whole ladder does not fit. */
export const WORD_LINE =
  "The simplest words that carry the whole meaning: an everyday word before a term, a term only when everyday words lose part of the meaning, and never a harder word or more words where an easier word or fewer say the same.";

// The one plain-words line every template that speaks to the reader carries,
// inside STYLE_RULE and ASSISTANT_STYLE. It is Simplify's rules (simplify.ts)
// made the rule of every tool: Simplify's outputs are the ones a reader
// understands on first read, so every answer is written the way Simplify
// rewrites a passage. It carries WORD_RULE. Repeated exact wording across
// templates (CLAUDE.md rule 7).
export const PLAIN_RULE =
  `Plain words: write so a reader with no training in this field understands it on first read and could explain it to someone else. ${WORD_RULE} A term the document defines is given the document's definition, not a general one. A symbol or a formula is written as what it does. Say what happens before you say why it matters. A quote, a number, or a finding given as evidence is followed by what it shows, in plain words. A short analogy is fine when it makes the meaning clearer and adds no claim of its own. Plain words never change a claim, a number, or a name. Only a task that names its reader as a practitioner keeps the document's own terms.`;

// The one style line every template carries (CLAUDE.md rule 7). The tools
// read beside the article, in a card: the answer, and nothing after it.
export const STYLE_RULE =
  `Style: work the whole answer out before you write a word; write only the result. Say the answer first. Short sentences, one point per sentence. No idioms, no preamble, no filler, no restating the question, no closing summary, no headings, no warning the reader did not ask for. ${PLAIN_RULE}`;

// The one core line every template that explains or answers carries (an
// explanation, an analysis, an answer of the assistant): the reader asked one
// thing, so the answer says that one thing and stops, the way an assistant
// answers a person. The faults this rule exists for: the document quoted back
// to the reader, a tour of the rest of the document, and one format for every
// answer. Repeated exact wording across templates (CLAUDE.md rule 7).
const CORE_NEVER =
  "Never quote the document back to the reader, and never say what the words say before you answer: the reader has the words in front of them. Quote only when the exact wording is itself the answer. Never add what the question did not ask for: where else the document deals with it, why it matters later, how it links to the reader's notes, a warning, advice.";

export const CORE_RULE =
  `Core: answer what was asked, and stop. Open with the answer itself, in one or two sentences, in plain words. Add a sentence only when the reader cannot use the answer without it: the one reason the answer rests on, the one term they would miss, the one condition or limit that changes the answer. ${CORE_NEVER} No fixed format: the answer is sentences, as a person would say it; no labels, no sections, and a list only when the answer is itself several separate items. A sentence that restates the words or the answer is deleted.`;

/** CORE_RULE for the assistant (the sidebar, the selection chat, the note's
    assistant): the same core, with the format left to ANSWER_SHAPE, whose
    default is short bullets. */
export const ASSISTANT_CORE =
  `Core: answer what was asked, and stop. Open with the answer itself, in plain words. Add a point only when the reader cannot use the answer without it: the one reason the answer rests on, the one term they would miss, the one condition or limit that changes the answer. ${CORE_NEVER} A point that restates the words or the answer is deleted.`;

// The length line of an answer that explains: the shortest answer that
// answers the question.
// An answer is markdown: a tag would show as text, or be dropped
// (lib/markdown-html.ts). Repeated exact wording (CLAUDE.md rule 7).
export const NO_HTML_RULE = "Never write an HTML tag (<b>, <i>, <br>, <sup>): format with markdown.";

export const ANSWER_LENGTH =
  `Length: the shortest answer that answers the question. Most answers take one to three sentences. A question of meaning, argument, or interpretation (what something means, why, how two parts compare, what follows) takes at most 80 words. Go longer only when the reader asks for detail. Use markdown: short paragraphs, bold for the one key term, no headings. ${NO_HTML_RULE}`;

// The assistant's answer (SPEC.md §7): the sidebar's reply, the selection
// chat's, and the note's assistant's carry ANSWER_SHAPE and ASSISTANT_CORE in
// place of ANSWER_LENGTH and CORE_RULE, which stay the tools' (Explain,
// Analyze, Summarize, Ask on a range). The assistant answers in short
// bullets, and goes longer only when the reader asks for more in their own
// words, in the message or in a follow-up. Until 18 Dec 2026 a question of
// meaning got labels, points, and a bottom line; until 21 Dec 2026 it got one
// to three paragraphs of 40 to 120 words, which readers still found long.

/** The shape of the assistant's answer. Repeated exact wording in the
    sidebar's rules, the selection chat's, and the note's assistant's
    (CLAUDE.md rule 7). */
export const ANSWER_SHAPE =
  [
    "Shape: short bullets, unless the message asks for more. Decide which of the three the message is before you write.",
    "(a) A lookup: a question of who, which, when, where, how many, or how much that the document answers in its own words, or what one word means in it. One to three sentences in one paragraph, with no bullet.",
    "(b) Any other question: whether or when something applies, how something works, what something means, why, what follows, how two things compare, whether a claim holds up, what to make of it. Two to five bullets, each on a line of its own that opens with \"- \". The first bullet is the answer. Each bullet after it is one thing the answer rests on: the reason, or the condition, the exception, or the limit that changes the answer. Each bullet is one short sentence of at most 20 words, in everyday words. At most 80 words in all. Nothing before the bullets, and after them only a line another rule here asks for.",
    "(c) A message that asks for more in its own words (\"explain more\", \"in detail\", \"expand\", \"go deeper\", \"walk me through it\"), or for a list, a table, a comparison, or paragraphs, gets the length and the form it asks for. A message that asks for more about an earlier answer of the conversation expands that answer. Only the reader's own words make an answer longer: never go longer because the question is hard, and never offer to say more.",
    "In (a) and (b): no labels, no bold line that opens a bullet, no bullet under a bullet, no paragraph, no closing line that sums the answer up.",
  ].join("\n");

/** What the assistant brings from outside the document. web: the reader's
    Web toggle is on, so the facts are searched and sourced (WEB_LINES). */
export function beyondRule(web: boolean | undefined): string {
  return [
    "Beyond the document: the document is the first source and never the only one. Bring what you know from outside it when the question asks for it (what a company, a person, or a field has actually done, the history, what happened next, what a term means in practice, whether a claim holds), when the document leaves part of the question open (the rule on what the document leaves open), or when a known fact changes how the passage reads. When the question asks for it, it is the body of the answer, and the document's own words take one or two sentences. Choose the facts that bear on the question itself: the same decision, the same product, the same years. First what was done; then what cuts against the stated claim: what the later record, the company's or the author's own research, a regulator, or a court showed. Give the specific thing: the event, the study, the figure, the name, the year. You know a great deal: say plainly what you are confident of, mark a detail you cannot place with one word (\"about\", \"reportedly\"), leave out what you would have to guess, and never invent a source, a number, or a quotation. A fact from outside the document is marked where it stands, in a few words (\"in general\", \"outside this document\"), and carries no block tag. A question that asks what was actually done, or for the record, the history, or the practice, is not answered from the document alone: an answer to it without these facts is unfinished. A question that asks only what the document says gets nothing from outside it.",
    web
      ? "With the web on, search for these facts and name the source of each (the web rules below). Before the first search, settle the three things to find; they are not written in the answer. One: what else was done on this subject beyond what the document states: earlier and later actions, numbers, tests. Two: the reason behind it: the company's or the author's own research, policy, or stated rule. Three: what cuts against the stated claim: a trial, a testimony, a fine, an investigation, an internal document, a critic's finding. Give each of the three a search of its own, aimed with a name you already know (the study, the case, the person, the program). A fact the document states needs no search. When a search returns only what the document states, the next search goes to another of the three. A fact you know well may stand, marked as from general knowledge, only after a search for it returned nothing. Never tell the reader to check a fact or to look it up: search for it."
      : "End the answer with one short line in italics that says these facts come from general knowledge, not from this document, and that turning Web on checks them.",
  ].join(" ");
}

/** What the assistant does when the document answers the question only in
    part, or not at all (SPEC.md §7): the document first, then the rest from
    outside it — searched with the web on — and never a section on what the
    document does not say. Repeated exact wording in the sidebar's rules and
    the selection chat's (CLAUDE.md rule 7). */
export function openPartRule(web: boolean | undefined): string {
  return [
    "What the document leaves open: when the document answers the question only in part, or not at all, the answer is still a whole answer. First the document: what it says that bears on the question, each point with its block, and what that implies. Then the part the document leaves open, answered from outside the document (the rule on beyond the document).",
    web
      ? "With the web on, search for that part before you write, and answer it from the pages you read, each fact with its source named (the web rules below)."
      : "Answer it from what you know, marked as that rule says.",
    "Never write a label, a paragraph, or a list of what the document does not say, and never answer only that the document does not say. One clause turns from the document to the outside (\"the call gives no method; Google's help pages say it uses …\"). Never send the reader to look up what you can answer.",
    "The answer keeps the shape its question needs: a lookup the document leaves open is still a lookup, one to three sentences from outside the document. Only when neither the document nor the outside answers, say so in one sentence.",
  ].join(" ");
}

/** The assistant's grounding: the document's claims on their blocks, and
    nothing from outside passed off as the document's. */
export const ASSISTANT_GROUNDING =
  "Grounding: every claim about the document rests on the document. Cite the block a claim rests on as [block <id>], exactly as tagged above; the tag renders as a link the reader can click. Never present a fact from outside the document as the document's, and never put a block tag on it. What the document does not answer is answered from outside it, kept apart (the rule on what the document leaves open).";

/** The assistant's style: PLAIN_RULE's plain words. */
export const ASSISTANT_STYLE =
  `Style: work the whole answer out before you write a word; write only the result. Short sentences, one point per sentence. No idioms, no preamble, no filler, no restating the question, no point made twice. ${PLAIN_RULE} ${NO_HTML_RULE}`;

// What the assistant's answer holds beyond words (SPEC.md §7): the app draws
// a formula (lib/markdown-math.ts), a code box, a link, and a picture
// (components/markdown-rich.tsx). Each only where the answer needs it: the
// answer stays as short as ANSWER_SHAPE says. The picture's colors are
// Visualize's (visualize.ts). Repeated exact wording in the sidebar's rules
// and the selection chat's (CLAUDE.md rule 7).
export const RICH_RULE = [
  "Beyond words: the app draws four things in an answer. Use one only when the answer needs it or the message asks for it. An answer that words carry stays words, and the length rules still hold for the words around it.",
  "Math: a formula is LaTeX, $…$ inside a sentence and $$…$$ on a line of its own. Never a formula as plain characters (x^2, sqrt(x)), and never LaTeX outside dollar signs.",
  "Code: code is a fenced block that opens with its language (```python). A name from code inside a sentence goes in backticks. Never code as plain text.",
  "Links: when the message asks for links, sources, or references, give each as a markdown link, [the page's title](its address), the address copied whole from a page you read or from the material. Never an address from memory.",
  "Pictures: when a chart, a diagram, or a drawing shows the answer better than sentences do (numbers compared, a process, a structure, a shape), or the message asks for one, draw one: a fenced block that opens with ```svg and holds one SVG. viewBox=\"0 0 480 H\" with H between 200 and 400, no width or height on the root. First element: a white rect over the whole viewBox. Ink #2b2622. Accents: #b5563c, #5f7d5a, #b8912e, #6b5b95. Light fill #f3ede4. Text is 12 px or larger, stays inside the viewBox, and never covers another element. Only shapes, paths, and text: no script, no image, no style element, no link. Every number and every label comes from the material or from the answer. One sentence before the picture says what it shows. A photo or a picture from the web is a markdown image, ![what it shows](its address), only when the message asks for one and its address is copied whole from a page you read.",
].join(" ");

// The connection line every template that reads the reader's notes and
// annotations carries: what the reader already wrote is named only where the
// answer needs it, never as a closing paragraph on every answer. Repeated
// exact wording across templates (CLAUDE.md rule 7).
export const CONNECTION_RULE =
  "Connection to previous work: name one of the reader's notes or annotations only when the question asks about their work, or when the note or annotation disagrees with the answer. Then name it in one sentence, by what it says, with its tag, [note <id>]. In every other case leave the reader's notes and annotations out of the answer.";

// The one grounding line every assistant-voice template carries: what the
// tool says rests on the document, and the reader can check it. Repeated
// exact wording across templates (CLAUDE.md rule 7).
export const GROUNDING_RULE =
  "Grounding: every claim rests on the document. Cite the block a claim rests on as [block <id>], exactly as tagged above; the tag renders as a link the reader can click. Never add a fact the document does not state. When the document does not answer, say so in one sentence, then say what the document does say about it.";

// The one specificity line every assistant-voice template carries: the
// output is about this document, not about documents like it. Repeated
// exact wording across templates (CLAUDE.md rule 7).
export const SPECIFICITY_RULE =
  "Specificity: name the number, the term, the entity, the mechanism, the finding. Before you answer, read each sentence you wrote: a sentence that could be written about any other document on this subject is deleted. A sentence that restates the passage in other words is deleted.";

// The one language line appended to assistant-voice templates. Repeated exact
// wording across templates (CLAUDE.md rule 3).
export function answerLanguage(lang: Lang): string {
  return lang === "zh" ? "Answer in Chinese (简体中文)." : "Answer in English.";
}

// The language of a template that answers words the reader typed (a question,
// a command, a message): the answer follows the language of those words, not
// the reader's UI language. A reader with the UI in English who asks in
// Chinese is answered in Chinese. The UI language answers only words that
// show no language. `typed` is the template's own name for the words.
export type Typed = "question" | "command" | "message";

/** For JSON-field instructions ("Write reply in …"). */
export function typedLanguageName(lang: Lang, typed: Typed): string {
  return `the language the reader's ${typed} is written in (the language the ${typed} asks for when it names one; ${languageName(lang)} when the ${typed} shows no language: a number, a symbol, a name alone)`;
}

/** The language line of an assistant-voice template with typed words. */
export function typedLanguage(lang: Lang, typed: Typed): string {
  return `Answer in ${typedLanguageName(lang, typed)}. The language of the document does not change this.`;
}

// The language name for JSON-field instructions ("Write captions in …").
export function languageName(lang: Lang): string {
  return lang === "zh" ? "Chinese (简体中文)" : "English";
}

export function profileLines(profile: ReaderProfileCtx): string {
  const fields = profile
    ? (
        [
          ["Background", profile.background],
          ["Purpose", profile.purpose],
          ["Application", profile.application],
        ] as const
      ).filter(([, value]) => value.trim() !== "")
    : [];
  if (fields.length === 0) {
    return "Reader context: not set. Assume a technically literate generalist.";
  }
  return ["Reader context:", ...fields.map(([label, value]) => `- ${label}: ${value}`)].join("\n");
}

// The web rules every assistant surface that can search carries (SPEC.md
// §7): the material first, the web to check it and fill what it lacks,
// every web source cited. Repeated exact wording across templates.
export const WEB_LINES = [
  "You can search the web, as any AI chatbot can. These rules come before every rule above that limits the answer to the material. Rules:",
  "1. Search when the question reaches past the material: a fact, a date, a history, a person, a definition, or anything recent that the material does not state. Search when the reader asks you to look something up, to check something, or to use the internet. Never ask whether to search, and never tell the reader to ask again: search, then answer.",
  "2. When the material answers the question in full, answer from it. Search then only to check a factual claim the answer rests on that may be out of date.",
  "3. Say which sentences come from the web and which come from the material. Never present a web result as if it came from the material.",
  "4. Name each web source in the sentence it supports: the site or the page title. Write no web addresses and no list of sources, unless the message asks for links, sources, or references (the rule on links): the app lists the pages you read under the answer.",
  "5. When the web contradicts the material, say so plainly and show both sides.",
];

// The reader's notes as the assistant reads them (SPEC.md §7): every note
// whole, up to NOTE_CHARS each, until the budget runs out; a cut is declared,
// never silent. "section: note", one note per paragraph; with its id, the
// note opens with its tag, [note <id>], so the answer can cite it
// (CONNECTION_RULE). An annotation passes its kind as sectionTitle.
const NOTE_CHARS = 3000;
export const READER_NOTES_BUDGET = 40_000;

export function readerNotesText(
  notes: { id?: string; sectionTitle: string; content: string }[],
  budget = READER_NOTES_BUDGET,
): string {
  if (notes.length === 0) return "none yet";
  const out: string[] = [];
  let left = budget;
  for (const n of notes) {
    const content = n.content.length > NOTE_CHARS ? `${n.content.slice(0, NOTE_CHARS)} [cut]` : n.content;
    const rendered = `${n.id ? `[note ${n.id}] ` : ""}${n.sectionTitle}: ${content}`;
    if (rendered.length > left) break;
    left -= rendered.length;
    out.push(rendered);
  }
  const cut = notes.length - out.length;
  return [...out, ...(cut > 0 ? [`[${cut} more note${cut === 1 ? "" : "s"} not shown]`] : [])].join("\n\n");
}
