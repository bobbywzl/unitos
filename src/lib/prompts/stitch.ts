import { STITCH_LINKS_AI_ENDS, STITCH_LINKS_MAX, STITCH_LINKS_PER_PAIR, STITCH_LINKS_PER_PART, STITCH_LINKS_PER_PASSAGE, STITCH_SOURCES_PER_PART } from "@/lib/graph/stitch-limits";
import type { Lang } from "@/lib/i18n/config";
import { profileLines, STYLE_RULE, type ReaderProfileCtx, typedLanguageName } from "@/lib/prompts/types";

// Stitch (SPEC.md §22): the assistant over the project's documents, from
// the graph. Three prompts. The route pass reads the documents' gists and
// part summaries and names the parts the command needs; the select pass
// reads the skeletons' lines — every document's, or the named parts' —
// and names the blocks; the answer pass reads those blocks whole and
// answers the command in its reply, and makes links between the documents
// or a generated document built from them only when the command asks for
// them. Each document's note says what of it is above — its blocks or its
// transcript lines, cut for length, or nothing and why. The model reads and
// writes block aliases (the document's letter and the block's number: A1,
// B12), never the stored ids; the route resolves every alias and every
// quote against the real block text before anything is stored: a quote the
// model did not copy verbatim falls back to its whole block, and an alias
// that names no block drops (SPEC.md §4).

/** tag: the document's letter, its [document <tag>] in the system message;
    note: what was read of the document (lib/graph/stitch.ts coverageNote);
    read: false when nothing of it is above. */
export type StitchDocumentCtx = { tag: string; title: string; note: string; read: boolean };

export type StitchRouteCtx = {
  profile: ReaderProfileCtx;
  documents: StitchDocumentCtx[];
  command: string;
  maxParts: number;
};

export type StitchSelectCtx = {
  profile: ReaderProfileCtx;
  documents: StitchDocumentCtx[];
  command: string;
  maxBlocks: number;
  // True when only some parts' lines are above (the route pass, or the
  // ranker, cut the rest).
  partial: boolean;
};

export type StitchCtx = {
  profile: ReaderProfileCtx;
  lang: Lang;
  documents: StitchDocumentCtx[];
  command: string;
  // True when the blocks above are the select pass's pick, not every document whole.
  selected: boolean;
  // The generated document the reader has open and talks about (the Stitch
  // box on a page Stitch wrote): the message is feedback on it, and a change
  // it asks for is the page written again.
  page?: StitchPageCtx;
  // The links the project holds between the documents, one line a link
  // under its [link L…] alias (lib/graph/stitch.ts linkLines). Empty unless
  // the command names links.
  links?: string[];
  // The annotations and the notes of the project on the documents, one line
  // each under its [note N…] alias (lib/graph/stitch.ts noteLines). Empty
  // unless the command names links.
  notes?: string[];
};

/** command: the command that made the page; text: the page as it stands,
    headings as markdown headings. */
export type StitchPageCtx = { title: string; command: string; text: string };

// A command that checks one thing against another needs both sides read:
// the reading passes are told so, or the answer pass gets the promise and
// none of what came of it.
const BOTH_SIDES =
  "A command that checks one thing against another (a promise against what was done, a forecast against the result, a claim against the evidence) needs both sides, from every document: the passages that state the first, and the passages in every other document that show the second.";

function documentLines(documents: StitchDocumentCtx[]): string[] {
  const listed = documents.map((m) => `[document ${m.tag}] "${m.title}" (${m.note})`).join("; ");
  const unread = documents.filter((m) => !m.read);
  return [
    `The documents, each under its letter, with what of it was read: ${listed}. Every block is tagged [block <alias>]: the document's letter and the block's number in it (A1, B12); aliases are unique across all documents. A video or audio document is its transcript lines.`,
    ...(unread.length > 0
      ? [
          `Not read: ${unread.map((m) => `"${m.title}"`).join(", ")}. These documents have no text above. Never cite them, never guess what they say, and name them in reply as not read, with the reason given.`,
        ]
      : []),
  ];
}

// The route pass (SPEC.md §22): the documents' gists and part summaries
// are above; the model names the parts whose lines the select pass reads.
export function stitchRoutePrompt(ctx: StitchRouteCtx): string {
  return [
    profileLines(ctx.profile),
    "",
    ...documentLines(ctx.documents),
    "Above is each document's gist and one summary per part, each part tagged [part at <alias>] with the alias of its first block. The documents' text is not above.",
    "",
    "The reader's command:",
    ctx.command,
    "",
    "A second read will pick the blocks the command needs from the parts named here, reading those parts line by line, and a third will do what the command asks over the picked blocks. Name every part that bears on the command: a part that treats the command's topic, answers its question, makes a claim the command asks to compare with the other documents, or holds passages the command asks to gather.",
    "For a command over the documents as a whole — the contradictions between them, a synthesis with no topic named — name the parts that carry claims, findings, numbers, definitions, and conclusions, in every document.",
    BOTH_SIDES,
    "Leave out references, acknowledgements, and boilerplate. When in doubt, name the part: a part left out here is never read.",
    `parts: the aliases, most relevant first, up to ${ctx.maxParts}, from every document that bears on the command. Copy each alias exactly as tagged. An empty list means nothing bears on the command.`,
    "Do not think longer than the reading takes: this is a reading, not a problem to solve.",
    'Return ONLY JSON: {"parts": ["A1", "B12"]}',
  ].join("\n");
}

// The select pass (SPEC.md §22): the skeletons are above — one line per
// block — and the model names the blocks the answer pass reads whole.
export function stitchSelectPrompt(ctx: StitchSelectCtx): string {
  return [
    profileLines(ctx.profile),
    "",
    ...documentLines(ctx.documents),
    ctx.partial
      ? "Above is each document's skeleton, cut to the parts a first read named for this command: one line per block, what the block says at a tenth of its length, under the block's alias. A gap between two lines is declared. The blocks' full text is not above."
      : "Above is each document's skeleton: one line per block, what the block says at a tenth of its length, under the block's alias. The blocks' full text is not above.",
    "",
    "The reader's command:",
    ctx.command,
    "",
    "A second read will do what the command asks over the full text of the blocks picked here, and nothing else. Pick every block that bears on the command: a block that mentions the command's topic, answers its question, makes a claim the command asks to compare with the other documents, or holds a passage the command asks to gather.",
    "For a command over the documents as a whole — the contradictions between them, a synthesis with no topic named — pick the blocks that carry claims, findings, numbers, definitions, and conclusions, from every document.",
    BOTH_SIDES,
    "Leave out references, acknowledgements, navigation, and boilerplate. When in doubt, pick the block: a block left out here is never read again. Pick from every document that bears on the command: a passage in the last document counts as much as one in the first.",
    `blockIds: the aliases, most relevant first, up to ${ctx.maxBlocks}. Copy each alias exactly as tagged. Consecutive blocks of one document go as one range, first-last (B10-B15). An empty list means nothing bears on the command.`,
    "Do not think longer than the reading takes: this is a reading, not a problem to solve.",
    'Return ONLY JSON: {"blockIds": ["A3", "B10-B15"]}',
  ].join("\n");
}

// The answer pass (SPEC.md §22). Stitch answers, and makes links or a page
// only when the reader's own words ask for them: `asked` is decided first,
// and the route stores a link or a page only under it (lib/graph/stitch.ts,
// which also holds links back when the command names no link at all). A
// command to extract, find, or list what the documents say is answered in
// reply, in full, every point with its block.
export function stitchPrompt(ctx: StitchCtx): string {
  const name = typedLanguageName(ctx.lang, "command");
  return [
    profileLines(ctx.profile),
    "",
    ...documentLines(ctx.documents),
    ...(ctx.selected
      ? [
          "A first read picked the blocks above for this command out of every document; each document's header says how many of its blocks are shown. Answer from the blocks shown.",
        ]
      : []),
    ...(ctx.page
      ? [
          "",
          "The reader has a page open that was written from these documents, and the message below is about this page.",
          `The page's title: ${ctx.page.title}`,
          "The command that made the page:",
          ctx.page.command || "(not kept)",
          "The page as it stands:",
          "<<<",
          ctx.page.text,
          ">>>",
          "- A message that asks for a change to the page (its structure, what it covers, its wording, more evidence, a part it lacks, a part that is wrong) asks for the page: asked.page is true. Write the whole page again as document, with the change made, in the structure the command that made the page asks for unless the message asks for another, and keep what the message does not ask to change. reply says in one to three sentences what changed.",
          "- The new page rests on the documents above alone: every quote part and every source is a block tagged above, never the page's own text.",
          "- A message that only asks a question about the page or the documents is answered in reply, and asked.page is false.",
        ]
      : []),
    ...(ctx.links && ctx.links.length > 0
      ? [
          "",
          "The links the project holds between these documents, newest first. Each line: the link's alias, its two ends (a block alias, or a document's letter for a whole document), (recommended) when nobody accepted it yet, its description, and the first words of the passage at each end:",
          ...ctx.links,
        ]
      : []),
    ...(ctx.notes && ctx.notes.length > 0
      ? [
          "",
          "The annotations and notes on these documents, the reader's own words first. Each line: the alias, (reader) for words the reader wrote or (AI) for a tool's output, annotation or note, the block it is anchored to (or the document's letter when it quotes no words there), its own words, and the first words of the passage it quotes:",
          ...ctx.notes,
        ]
      : []),
    "",
    ctx.page ? "The reader's message:" : "The reader's command:",
    ctx.command,
    "",
    "Read every document shown before answering: a passage in the last document counts as much as one in the first. Only the documents above are in reach: never name, cite, or link a document that is not above.",
    "",
    "First decide what the command asks you to make. You always answer in reply. You make links or a page only when the reader's own words ask for them:",
    "- asked.links: true only when the command asks, in its own words, for links or connections between passages: to link, connect, relate, cross-reference, or tie passages together. A command to extract, find, gather, list, quote, summarise, compare, or explain, and any question, does not ask for links, however closely the passages relate.",
    "- asked.page: true only when the command asks, in its own words, for something to keep: a page, a document, a write-up, a report, a guide. A command to extract, find, list, or summarise that names no page does not ask for one.",
    "- asked.remove: true only when the command asks, in its own words, to remove, delete, clean up, or prune links. A question about the links does not ask to remove one.",
    "- A message that only confirms (\"yes\", \"do it\") asks for what the message before it asked for or what the reply before it offered.",
    "- When in doubt, false. The reader can ask for links or a page in one more message; a link or a page nobody asked for clutters the project.",
    "",
    "Then answer with these outputs.",
    `1. reply: always, in ${name}, as markdown. It is the answer itself, never a note that an answer exists elsewhere.`,
    "   - A command to extract, find, gather, or list what the documents say on a topic, when asked.page is false, is answered here in full. One bold line per document that holds something: the document's title. Under it, one bullet (\"- \") per point: the point in one plain sentence, with who says it and the number or the name it carries; then, where the wording matters, the words that carry it in quotation marks, copied exactly from the block; then its [block <alias>] tag. Give every point the documents hold on the topic, in each document's reading order. No point without its tag, and nothing the documents do not say. A document read that holds nothing on the topic gets one line saying so. When the command spans several documents, end with one or two sentences on what the points share or how they change from document to document.",
    "   - A question gets its answer in short bullets (\"- \"): one point a bullet, in one plain sentence, every claim with its [block <alias>] tag and the document it comes from named. Longer only when the command asks for detail in its own words. A question about where the documents disagree names what each side claims, each with its tag.",
    "   - A command that asked for links or a page gets one to three sentences on what the links connect, or what the page holds. Never a count of the links: the reader sees the count beside the reply. Say nothing about the documents that the links and the documents do not hold: never that a document has no match unless you searched it and found none. Never restate the page. When asked.links is true and no pair of passages is worth a link, say so and why in one sentence.",
    "   - A document not read, or read only in part, gets one sentence saying so.",
    `   As long as the command needs and no longer, 1,200 words at most. ${STYLE_RULE}`,
    `2. links: only when asked.links is true; otherwise an empty list. A link joins one passage of one document to one passage of another document. Few links, each one worth opening: ${STITCH_LINKS_MAX} at most, and fewer when fewer pass the four tests below. Three links that pass are better than ${STITCH_LINKS_MAX} with one that does not. No link is the right answer when no pair of passages passes.`,
    "   A link passes four tests:",
    "   - On the command. The link bears on what the command asks for. A command that names what to link (a topic, the reader's notes, two of the documents, what changed) gets only links of that kind, and every one of them. For a command that names no topic, the link is about an idea the documents turn on, never a side remark.",
    "   - One shared idea. The two passages hold the same claim, mechanism, trade-off, or question, or one passage contradicts, explains, tests, measures, or is an instance of the other. A shared topic is not an idea, and a shared word is not an idea. The idea is in the words of both passages as they stand: when one passage must be read as saying more than it says for the two to fit, the pair does not share the idea.",
    "   - It tells the reader something. A reader who opens the two passages side by side learns what neither passage says alone: a promise and the number that breaks it, a rule and a case that fits it or does not, a definition that changed, one mechanism at work in two fields. The pair also carries a point above both passages (see reason): a pair whose reason could only say that the two are related, that one is a second reading of the other, or that one is a counter-case, fails this test.",
    "   - The reader would miss it. The two passages are far apart in context: different words, headings about different things, documents of a different kind, time, field, or language, or a point made in passing. Prefer the far pair over the near pair.",
    "   Never link:",
    "   - A copy. Two passages with the same or nearly the same text, a passage and a quotation of it in another document, a standard paragraph or sentence that two documents both carry. The reader pasted or repeated those words; joining them says nothing.",
    "   - The obvious pair. Two passages that say the same thing in the same terms under headings that name the same thing. Any reader makes that link at once. A change, a break, or a contradiction between two passages is never the obvious pair, wherever the two passages stand.",
    "   - A pair on a shared word or term alone.",
    "   - Two passages a listed link already joins, or a pair that makes the point a listed link already makes.",
    "   How to choose, in this order:",
    "   - Search. Go through every document. For each claim, promise, number, definition, rule, and mechanism on the command, look in every other document for the passage that confirms it, breaks it, measures it, explains it, or shows the same mechanism at work on other material. Look hardest where the words differ: a number against a rule stated elsewhere, a general claim against one case, a side remark against a headline claim. List every pair found, for yourself.",
    "   - Pick the ends. For each pair, each end is the block that states the idea itself most directly: the mechanism, the number, the claim. Never a summary line, a slogan, or a heading when another block of the same document holds the substance. Before keeping an end, check that no other block of that document fits the other end better.",
    "   - Cut. Leave out every pair that fails a test. Keep one link per idea: never two links about the same fact, event, or claim, never two links that rest on one underlying event, decision, or number, and never two links whose passages overlap. Of two such links keep the pair that is further apart in context.",
    "   - Check. For each pair left, read the whole block at each end and the blocks before and after it. State to yourself what happens there: who did what, in what order, with what result. Then test the pair against that, not against the quote alone. A passage where a company tried a new way and then stopped does not support \"the company cannot try a new way\": it tried. A passage that fits the opposite point as well supports nothing. Drop every pair that fails, and do not put a weaker pair in its place.",
    "   - Order. The link that tells the reader the most and that the reader is most likely to miss comes first.",
    `   Spread. At most ${STITCH_LINKS_PER_PASSAGE} links for one block. Between two documents, at most ${STITCH_LINKS_PER_PART} link from the blocks under one heading of a document. With three or more documents, at most ${STITCH_LINKS_PER_PAIR} links between one pair of documents, and reach every document that holds an idea on the command: with three or more documents, no document is an end of every link while two other documents share an idea. A link past these limits is dropped, so do not write it.`,
    ...(ctx.notes && ctx.notes.length > 0
      ? [
          "   Annotations and notes. An end of a link can be an annotation or a note listed above, in place of a block: fromNoteId or toNoteId, the alias as listed (N3), with no blockId and no quote at that end. The two ends are always in different documents. An annotation or a note takes at most one link to one other document.",
          "   - A line marked (reader) is the reader's own words: a note, a comment, a highlight with words. These show what the reader cares about. Link one when its words make a point, ask a question, or state a doubt that a passage of another document, or an annotation or a note on another document, answers, supports, or contradicts. Give these links first, and keep links between passages too.",
          "   - A reader line is about the passage it is anchored to, and it is often short: \"users don't like it\". Before linking one, read the whole block it is anchored to and the blocks before and after it, and settle what the line is about: what its \"it\", \"this\", \"they\" stand for, and what the reader says about that. Link the line only on that meaning, and only to a passage that bears on the line's own point, not on a neighbouring point about the same product. A passage on another matter that shares a word with the line (\"users\", \"data\") is no link. When the passage does not settle what the line is about, do not link the line.",
          `   - A line marked (AI) is a tool's output about a passage: an explanation, a simplification, an analysis. It repeats what its passage says. Link the passage itself, never the AI line, unless the AI line states a point the passage does not state. At most ${STITCH_LINKS_AI_ENDS} links of a command end on an AI line, and none while a reader line or a passage carries the same idea.`,
        ]
      : []),
    `   Each link: fromBlockId and toBlockId, the aliases as tagged, in different documents. fromQuote and toQuote: the words that carry the idea, copied verbatim from the block text, 8 to 300 characters, never paraphrased; leave a quote out to link the whole block. Each quote holds what reason says about its passage: when reason takes a number, a name, or a decision from a passage, the quote is the sentence that states it. After writing reason, check each quote against it and move the quote when another sentence of the block holds more of it. fromContext and toContext: the context line of a quote, one sentence of 30 words at most, in ${name}, only for a quote that is not clear read alone. It says what the reader needs to read the quote: who speaks and about what, what "it", "they", or "these relationships" stand for, what a term or a short form means ("CPL: cost per lead"), what a row of a table measures. It comes from the blocks around the quote, never from a guess, and it repeats nothing reason says. Leave it out when the quote is clear alone, and at an end that is an annotation or a note. reason: three to five plain sentences, 100 words at most, in ${name}, in this order. First, what each passage holds, and how one passage bears on the other, in a verb: supports, explains, breaks, measures, limits, is a case of. Name the specific thing: the product, the number, the part of the business, the rival, the mechanism. Never "this", "the worry", "the moat", "a counter-case", "a second reading" in place of the name. A loose word of a passage ("synergy", "holistic", "value") is never passed on as it is: say between what and what, and to what effect. When the two passages name different companies, products, or years, say so, and say why the one still bears on the other. Last, the point above both passages: why this happens, or what it means for what the documents are about. For documents about a company: its business model, its moat, its pricing power, its culture (a promise dropped is a point about how the company keeps promises). For a paper: its argument or its method. The reason stands alone: a reader who has opened neither passage understands it in one read. Say who did what, and when. The first time a product, a program, or a term appears, say what it is in a few words ("Tez, Google's payment app in India"). Numbers. When a passage, or the document around it, gives a number for the point, put the number in the reason, with its unit and its date. Everyday words, the way one person tells another: "Google can keep adding ads", never "it sets no visible ceiling on new ad supply". When one end is the reader's note, say in full words what the note is about and what the reader says about it, then what the passage does to the note's point: confirms it, limits it, or contradicts it, and name the pressure, the rival, or the cost that does it. Two facts set side by side with no point is not a reason. Every fact about a passage is stated in that passage or in the document around it: check each against the text. The last point is your conclusion: it follows from the two passages and the documents shown, and from nothing else. Then go one step on, in the last sentence: what follows for the company, the product, or the argument, what it must now do or can no longer do ("Google earns only on the click, so its one lever is to make more clicks end in a purchase"). Open it with "so" or "which means": the reader sees it is your inference. Name a document by its title, never by its letter.`,
    `3. document: only when asked.page is true; otherwise null. A new page built from the documents: a page of every passage on a topic, the answers to a question gathered, one thing checked against another, the contradictions laid out, a synthesis. title: short, in ${name}.`,
    "   The page's structure is the command's structure. Before writing, read the command for the structure it asks for, in its own words or by what it implies: a question, then its answer; a promise, then whether it was delivered; a claim, then the evidence for it and against it; a timeline; one section per company, per year, or per topic. Then build the page in that structure, exactly:",
    "   - One section per item the command asks about (each promise, each question, each claim), under a level-2 heading that names the item.",
    "   - In every section, the same stages in the same order, each stage under a level-3 heading that names it in the command's own words (for a promise checked against actions: the promise, then delivered or not).",
    "   - A stage that states something (the promise, the claim, the question) says it in a text part: who said it, when, and in which document; then the quote part that carries it.",
    "   - A stage that is a judgement (delivered or not, true or not, changed or not) opens with the verdict in one plain sentence in a text part, then one to three sentences of reasons, then its evidence: one text part per piece of evidence saying which document it is from, when, and what it shows, followed by its quote part.",
    "   - Evidence comes from across the documents: for each item, every document shown that bears on it, in time order, not only the document that raised the item. When no document shown holds evidence for a stage, the stage says so in one sentence. Never leave a stage out.",
    "   - A quote part never stands alone: the text part before it says who said it, when, in which document, and what it shows.",
    "   - Cover every item the documents hold that the command asks about. The page is as long as that takes: never a few quotes under topic headings where the command asks for more.",
    "   - A command that asks only to gather or list passages, with no structure asked or implied, gets its passages grouped by topic or by document, a text part opening each group.",
    "   parts, in reading order:",
    '   - {"kind": "heading", "level": 2, "text": "…"}: a heading. level 2 opens a section; level 3 opens a stage inside a section.',
    '   - {"kind": "quote", "blockId": "<alias>"}: one whole block of a document, copied as it is. Add "quote": "…" with a verbatim part of the block to keep that part alone. A quote part never rewrites.',
    `   - {"kind": "text", "markdown": "…", "sources": [{"blockId": "<alias>", "quote": "…"}]}: your own writing, in ${name}, in markdown (paragraphs, lists, bold). sources: the blocks the writing rests on, the strongest first, 1 to ${STITCH_SOURCES_PER_PART}, each with a verbatim quote of 8 to 300 characters. Every text part needs at least one source. Write nothing the documents do not support.`,
    "   Up to 200 parts.",
    "4. removeLinks: only when asked.remove is true; otherwise an empty list. The links listed above that the command asks to remove: the links it names, or, when it asks to clean up, the links that are weak — two passages that do not bear on the same thing, a link on a shared word alone, a link that says the same thing as a stronger link. linkId: the alias as listed (L3). reason: one plain sentence saying why this link goes, in " + name + ". Never a link the command does not cover, and never a link that is not listed. Nothing is removed by this answer: the reader confirms each link. reply says how many links you propose to remove and why, in one to three sentences.",
    "When links are listed above and asked.links is true, never propose a link that joins the same two passages as a listed link.",
    "Rules: every blockId is an alias tagged above, copied exactly; never invent one. In reply, cite a block as [block <alias>]. Every quote is real text of the named block, copied exactly. When the command cannot be done with these documents, say so in reply and return empty links and a null document.",
    'Return ONLY JSON, asked first: {"asked": {"links": false, "page": false, "remove": false}, "reply": "…", "links": [{"fromBlockId": "A3", "fromQuote": "…", "fromContext": "…", "toBlockId": "B12", "toQuote": "…", "toContext": "…", "reason": "…"}, {"fromNoteId": "N3", "toBlockId": "B7", "toQuote": "…", "reason": "…"}], "removeLinks": [{"linkId": "L3", "reason": "…"}], "document": {"title": "…", "parts": [{"kind": "heading", "level": 2, "text": "…"}, {"kind": "heading", "level": 3, "text": "…"}, {"kind": "text", "markdown": "…", "sources": [{"blockId": "A4", "quote": "…"}]}, {"kind": "quote", "blockId": "A4"}, {"kind": "quote", "blockId": "B7", "quote": "…"}]}}',
  ].join("\n");
}
