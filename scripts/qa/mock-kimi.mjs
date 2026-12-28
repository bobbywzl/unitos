// Deterministic model mock for the QA autoloop: Moonshot's OpenAI-compatible
// chat completions on /v1/chat/completions, plus the Formula API endpoints the
// web-search tool uses, and Anthropic's Messages API on /v1/messages for the
// import's model (lib/claude.ts). Sniffs each prompt and returns valid,
// context-aware output: real block ids, real quotes, schema-exact JSON — so
// every AI flow (SIMPLIFY, SALIENCE, DISTILL, assistant ask and act with matches,
// the assistant's suggestions, the import's passes) runs end-to-end with zero
// external calls. Point the app
// at it with
//   MOONSHOT_API_KEY=mock MOONSHOT_BASE_URL=http://localhost:3399/v1
//   ANTHROPIC_API_KEY=mock ANTHROPIC_BASE_URL=http://localhost:3399/v1
import { readFileSync } from "node:fs";
import http from "node:http";

// MOCK_PORT runs a second mock beside the shared one (a worker's own).
const PORT = Number(process.env.MOCK_PORT) || 3399;

function textOf(content) {
  if (typeof content === "string") return content;
  // A picture part reads as the line [mock image], so a scripted answer can
  // match on the pictures a call carries (MOCK_ANSWERS).
  if (Array.isArray(content)) return content.map((c) => c.text ?? (/image|file/.test(c.type ?? "") ? "[mock image]" : "")).join("\n");
  return "";
}

function parseBlocks(all) {
  // [block <id>] (TYPE)\n<text until blank line before next [block or end>
  const blocks = [];
  // A timed block's tag carries its seconds: (TRANSCRIPT 0.0s–14.0s).
  const re = /\[block ([^\]]+)\] \(([A-Z]+)[^)]*\)\n([\s\S]*?)(?=\n\n\[block |\n\nDocument title:|$)/g;
  let m;
  while ((m = re.exec(all))) blocks.push({ id: m[1], type: m[2], text: m[3] });
  return blocks;
}

// The assistant's suggestions (SPEC.md §29): ops on the scope's real blocks.
// Over blocks: the first paragraph's first three words replaced, the second
// paragraph rewritten with one word changed, a heading and a paragraph after
// the first heading, the last paragraph (of three or more) set to h2, and a
// first draft in a document with no words. On selected words: their first
// three words replaced. Every answer ends with one misquoted change, which
// the server skips.
function suggestOps(all) {
  const at = all.indexOf("Suggest edits to the document above.");
  const ask = all.slice(at);
  const styled = ask.match(/^Paragraph styles in the scope: (.*)$/m)?.[1] ?? "";
  const scope = new Set([...styled.matchAll(/\[block ([^\]]+)\]/g)].map((m) => m[1]));
  const blocks = parseBlocks(all.slice(0, at))
    .map((b) => ({ ...b, text: b.text.trim() }))
    .filter((b) => scope.has(b.id));
  const firstWords = (text) => text.split(/\s+/).slice(0, 3).join(" ");
  const ops = [];
  const selected = ask.match(/^Scope: the selected words\.\n\[block ([^\]]+)\] "([^\n]*)"$/m);
  if (selected) {
    ops.push({ op: "replace_words", blockId: selected[1], find: firstWords(selected[2]), text: "Mock words", why: "Mock: the first words, reworded." });
  } else {
    const paragraphs = blocks.filter((b) => b.type === "PARAGRAPH" && b.text.split(/\s+/).length >= 3);
    const heading = blocks.find((b) => b.type === "HEADING");
    const [first, second] = paragraphs;
    if (first) ops.push({ op: "replace_words", blockId: first.id, find: firstWords(first.text), text: "Mock opening", why: "Mock: the opening words, reworded." });
    if (second) {
      const words = second.text.split(" ");
      words[1] = "mock";
      ops.push({ op: "rewrite_block", blockId: second.id, text: words.join(" "), why: "Mock: one word changed." });
    }
    if (heading) ops.push({ op: "insert_blocks", afterBlockId: heading.id, markdown: "## Mock heading\n\nMock paragraph.", why: "Mock: a heading and a paragraph added." });
    if (paragraphs.length >= 3) ops.push({ op: "set_style", blockId: paragraphs[paragraphs.length - 1].id, style: "h2", why: "Mock: the last paragraph made a heading." });
    if (!first && ask.includes("Scope: the whole document.")) {
      ops.push({ op: "insert_blocks", afterBlockId: null, markdown: "# Mock draft\n\nMock paragraph.", why: "Mock: a first draft." });
    }
  }
  const misquoted = selected?.[1] ?? blocks.find((b) => b.type === "PARAGRAPH")?.id;
  if (misquoted) ops.push({ op: "replace_words", blockId: misquoted, find: "words the document never had", text: "anything", why: "Mock: a misquoted change." });
  console.log("[mock suggest]", ops.length, "ops");
  return JSON.stringify({ summary: `Mock: ${ops.length} changes suggested.`, ops });
}

// A message that asks for a change (the selection chat's command, the
// panel's question) on a document with rich text becomes one suggest action.
const CHANGE_RX = /\b(make|rewrite|rephrase|shorten|shorter|fix|change|edit|turn|formal|casual|add|remove|delete)\b/i;

// Scripted answers, for a QA run that needs a given answer (a model's
// realistic output, a malformed one): .qa/mock-answers.json, or the file
// MOCK_ANSWERS names, read on every call, holds [{match, text}]; the first
// entry whose match, a regular expression, finds the prompt answers with
// its text. No file, no entry that matches: the sniffing below answers.
function scripted(all) {
  let entries;
  try {
    entries = JSON.parse(readFileSync(process.env.MOCK_ANSWERS ?? ".qa/mock-answers.json", "utf8"));
  } catch {
    return null;
  }
  for (const entry of Array.isArray(entries) ? entries : []) {
    try {
      if (new RegExp(entry.match).test(all)) {
        console.log("[mock scripted]", entry.match);
        return String(entry.text);
      }
    } catch {
      // A match that is no regular expression answers nothing.
    }
  }
  return null;
}

// The grammar check (lib/prompts/grammar.ts): a few plain rules a careful
// editor would apply, each issue the exact wrong words of its paragraph.
const GRAMMAR_RULES = [
  [/\b([A-Za-z]+) \1\b/i, (m) => m[1], "Repeated word"],
  [/\b([Aa]) ([aeiouAEIOU][a-z]+)/, (m) => `${m[1]}n ${m[2]}`, "Use \u201can\u201d before a vowel sound"],
  [/\b(could|would|should) of\b/i, (m) => `${m[1]} have`, "Use \u201chave\u201d after a modal verb"],
  [/\b([Tt])heir (is|are|was|were)\b/, (m) => `${m[1]}here ${m[2]}`, "\u201cThere\u201d points to a place or fact"],
  [/\bless (people|things|words|notes|books|errors)\b/i, (m) => `fewer ${m[1]}`, "Use \u201cfewer\u201d for things you count"],
  [/\bit's own\b/i, () => "its own", "\u201cIts\u201d is the possessive"],
  [/\b(he|she|it) (go|have|do|make|say|want|need)\b/i, (m) => `${m[1]} ${{ go: "goes", have: "has", do: "does", make: "makes", say: "says", want: "wants", need: "needs" }[m[2].toLowerCase()]}`, "The verb must agree with its subject"],
];
function grammarIssues(all) {
  const paragraphs = [...all.matchAll(/\[paragraph ([^\]]+)\]\n([\s\S]*?)(?=\n\n\[paragraph |\n\nRules:)/g)].map((m) => ({ id: m[1], text: m[2] }));
  const out = paragraphs.map(({ id, text }) => {
    const issues = [];
    for (const [rx, fix, reason] of GRAMMAR_RULES) {
      const m = text.match(rx);
      if (m) issues.push({ wrong: m[0], replacement: fix(m), reason });
    }
    return { id, issues };
  });
  console.log("[mock grammar]", out.length, "paragraphs", out.reduce((n, p) => n + p.issues.length, 0), "issues");
  return JSON.stringify({ paragraphs: out });
}

function buildResponse(all) {
  const script = scripted(all);
  if (script !== null) return script;
  // Words from a figure (SPEC.md §7): a command that says "under" puts the
  // figure's text and its key points under it; any other reads them out.
  const figure = all.match(/^Words from the figure \(block ([^)]+)\)/m)?.[1];
  if (figure && all.includes('"actions"')) {
    const command = all.match(/^Command: (.*)$/m)?.[1] ?? "";
    const text = "A study led by Jane Gillette (1999) tested college undergraduates on 24 video clips.";
    const points = "Students guessed 24 clips\nVerbs were harder than nouns";
    // One shape, the one the command names: the key points, else the text.
    const keyPoints = /key points|main points|summar|bullet/i.test(command);
    if (!/under|below|beneath/i.test(command)) {
      return JSON.stringify({ reply: keyPoints ? `- ${points.replace("\n", "\n- ")}` : text, actions: [], matches: [] });
    }
    return JSON.stringify({
      reply: keyPoints ? "The figure's key points go under it." : "The figure's text goes under it.",
      matches: [],
      actions: [
        keyPoints
          ? { type: "insert_paragraph", afterBlockId: figure, kind: "list", text: points, description: "Put the key points under the image" }
          : { type: "insert_paragraph", afterBlockId: figure, text, description: "Put the text under the image" },
      ],
    });
  }
  if (all.includes("Suggest edits to the document above.")) return suggestOps(all);
  if (all.includes("Check each paragraph below for grammar and wording problems.")) return grammarIssues(all);
  // The panel at This page scope: the answer, then the actions fence.
  if (all.includes("Rules for actions:") && all.includes("- suggest {") && CHANGE_RX.test(all.match(/^Question: (.*)$/m)?.[1] ?? "")) {
    const action = { type: "suggest", instruction: "Make the whole document formal.", description: "Make the document formal" };
    return `Mock answer: the suggestions make the document formal.\n\n\`\`\`actions\n${JSON.stringify([action])}\n\`\`\``;
  }
  // The selection chat: no reply, one suggest action.
  if (all.includes('"actions"') && all.includes("- suggest {") && CHANGE_RX.test(all.match(/^Command: (.*)$/m)?.[1] ?? "")) {
    return JSON.stringify({ reply: null, actions: [{ type: "suggest", instruction: "Shorten it", description: "Shorten" }], matches: [] });
  }

  const blocks = parseBlocks(all);
  const paragraphs = blocks.filter((b) => b.type === "PARAGRAPH" && b.text.length > 40);

  // Import PDF classification: article or handwritten, by the yield the prompt
  // reports — the mock cannot see the page images.
  if (all.includes('"kind"') && all.includes("handwritten")) {
    const pages = Number(all.match(/\((\d+) pages\)/)?.[1] ?? 1);
    const chars = Number(all.match(/yielded (\d+) characters/)?.[1] ?? 0);
    return JSON.stringify({ kind: chars / Math.max(1, pages) < 100 ? "handwritten" : "article" });
  }

  // Conversion: handwritten pages → text blocks imitating the notes' formatting.
  if (all.includes('"blocks"') && all.includes("Transcribe them into text blocks")) {
    const first = Number(all.match(/pages? (\d+)/i)?.[1] ?? 1);
    return JSON.stringify({
      blocks: [
        { type: "HEADING", level: 1, page: first, text: "Mock heading from the notes" },
        {
          type: "PARAGRAPH",
          page: first,
          text: "Mock transcription of the handwritten page, kept word for word.",
        },
        { type: "LIST", page: first, text: "- first point\n- second point" },
        { type: "TABLE", page: first, text: "Item\tCount\nPages\t2" },
        { type: "EQUATION", page: first, text: "E = mc^2" },
      ],
    });
  }

  // DISTILL (document and corpus): quotes with captions from real blocks. The
  // corpus prompt carries [document <id>] "title" headers; pull one quote from
  // each of the first two documents so the answer spans the corpus.
  if (all.includes('"caption"') && all.includes('"quotes"')) {
    const headers = [...all.matchAll(/\[document ([^\]]+)\] "/g)];
    const pick = (list) => list.filter((b) => b.type === "PARAGRAPH" && b.text.length > 80)[0];
    const quoteOf = (b, caption) => ({
      blockId: b.id,
      start: 0,
      end: Math.min(120, b.text.length),
      caption,
    });
    if (headers.length >= 2) {
      const one = pick(parseBlocks(all.slice(headers[0].index, headers[1].index)));
      const end = headers.length > 2 ? headers[2].index : all.length;
      const two = pick(parseBlocks(all.slice(headers[1].index, end)));
      const quotes = [];
      if (one) quotes.push(quoteOf(one, "The defaults memo grounds the market-power argument in the payment economics."));
      if (two) quotes.push(quoteOf(two, "The second document extends the same market-power argument to platform revenue."));
      return JSON.stringify({ quotes });
    }
    const p1 = pick(blocks);
    return JSON.stringify({ quotes: p1 ? [quoteOf(p1, "The passage answers the question directly in the document's own terms.")] : [] });
  }

  // Stitch (SPEC.md §22), the select pass: the first three lines of every
  // document's skeleton, aliases only.
  if (all.includes('"blockIds"') && all.includes("A second read will do what the command asks")) {
    const blockIds = [];
    for (const section of all.split(/\n(?=\[document [A-Z]+\] ")/)) {
      [...section.matchAll(/\[block ([A-Z]+\d+)\]/g)].slice(0, 3).forEach((m) => blockIds.push(m[1]));
    }
    console.log("[mock stitch select]", blockIds.length, "blocks");
    return JSON.stringify({ blockIds });
  }

  // Stitch, the answer pass. The stand-in always returns one link between
  // the first two documents (one end a verbatim quote, one end the whole
  // block) and a page of one whole-block quote part per document and one
  // text part with sources, whatever the command asks: a careless model.
  // What it says the command asked for (`asked`) follows the command's
  // words, so the route's own rule is what a check sees: links for a
  // command that says link or connect, a page for one that says page or
  // document. Markers in the command bend it for the checks:
  //   MOCK-CLAIMS-L / MOCK-CLAIMS-P  asked says true whatever the words
  //   MOCK-NO-ASKED                       the answer carries no `asked`
  //   MOCK-OUTSIDE:<blockId>              one more link, to a block that is
  //                                       not among the documents read
  // The reply cites blocks the ways a model does: one tag, a tag naming two
  // blocks, and a tag that names no block.
  if (all.includes('"reply"') && all.includes('"parts"') && /\[document [^\]]+\] "/.test(all)) {
    const headers = [...all.matchAll(/\[document ([^\]]+)\] "/g)];
    const firstParagraph = headers.map((h, i) => {
      const end = i + 1 < headers.length ? headers[i + 1].index : all.length;
      return parseBlocks(all.slice(h.index, end)).find((b) => b.type === "PARAGRAPH" && b.text.length > 40);
    });
    const command = /The reader's (?:command|message):\n([^\n]*)/.exec(all)?.[1] ?? "";
    // The Stitch box on a page Stitch wrote: the message is about the open
    // page, and the stand-in writes the page again, a stage under a section.
    const revising = all.includes("The page as it stands:");
    const [one, two] = firstParagraph;
    const links =
      one && two
        ? [{ fromBlockId: one.id, fromQuote: one.text.slice(0, 60), toBlockId: two.id, reason: "Mock: both passages make the same claim." }]
        : [];
    // An annotation or a note is listed: one more link, from the first one
    // noteListed to the first paragraph of another document.
    const noteListed = /\[note (N\d+)\] (?:\((?:reader|AI)\) )?(?:annotation|note) (?:on|in) ([A-Z]+)/.exec(all);
    if (noteListed) {
      const other = firstParagraph.find((b) => b && !b.id.startsWith(noteListed[2]));
      if (other) links.push({ fromNoteId: noteListed[1], toBlockId: other.id, toQuote: other.text.slice(0, 60), reason: "Mock: the passage answers the annotation." });
    }
    // MOCK-MANY: a model that floods. Every paragraph of the first document (the seed's documents repeat one text, so paragraph i goes to paragraph i + 2: the same paragraph twice is a copy, which the route drops)
    // linked to a paragraph of the second, 14 at the most; the route keeps
    // STITCH_LINKS_MAX and spreads them (lib/graph/link-pick.ts).
    if (command.includes("MOCK-MANY") && headers.length >= 2) {
      const paragraphsOf = (i) => {
        const end = i + 1 < headers.length ? headers[i + 1].index : all.length;
        return parseBlocks(all.slice(headers[i].index, end)).filter((b) => b.type === "PARAGRAPH" && b.text.length > 40);
      };
      const [first, second] = [paragraphsOf(0), paragraphsOf(1)];
      for (let i = 0; i < 14 && i < first.length && second.length > 0; i++) {
        links.push({ fromBlockId: first[i].id, toBlockId: second[(i + 2) % second.length].id, reason: `Mock: flood link ${i + 1}.` });
      }
    }
    const outside = /MOCK-OUTSIDE:(\S+)/.exec(command)?.[1];
    if (one && outside) links.push({ fromBlockId: one.id, toBlockId: outside, reason: "Mock: a link to a block that was not read." });
    const parts = [];
    firstParagraph.forEach((b, i) => {
      if (!b) return;
      parts.push({ kind: "heading", level: 2, text: `Document ${i + 1}` });
      if (revising) parts.push({ kind: "heading", level: 3, text: "Mock stage" });
      parts.push({ kind: "quote", blockId: b.id });
    });
    if (one) {
      parts.push({
        kind: "text",
        markdown: "**Mock summary.** The documents agree on the point above.",
        sources: [{ blockId: one.id, quote: one.text.slice(0, 40) }],
      });
    }
    const asked = {
      links: /\b(link|connect)/i.test(command) || command.includes("MOCK-CLAIMS-L"),
      page: revising || /\b(page|document)\b/i.test(command) || command.includes("MOCK-CLAIMS-P"),
      // A command to remove links: the stand-in names the first two links
      // listed, and one alias that names no link.
      remove: /\b(remove|delete)\b/i.test(command),
    };
    const listed = [...all.matchAll(/^\[link (L\d+)\]/gm)].map((m) => m[1]).slice(0, 2);
    const removeLinks = asked.remove
      ? [...listed, "L999"].map((linkId) => ({ linkId, reason: "Mock: the two passages do not bear on the same thing." }))
      : [];
    const reply = [
      "**Mock document one**",
      `- Mock point one [block ${one?.id ?? "A1"}].`,
      `- Mock point two [block ${one?.id ?? "A1"}, ${two?.id ?? "B1"}].`,
      "- Mock point three [block ZZ999].",
    ].join("\n");
    console.log("[mock stitch]", JSON.stringify(asked), links.length, "links,", parts.length, "parts");
    return JSON.stringify({
      ...(command.includes("MOCK-NO-ASKED") ? {} : { asked }),
      reply,
      links: asked.remove ? [] : links,
      removeLinks,
      document: parts.length > 0 ? { title: revising ? "Mock stitched page, written again" : "Mock stitched page", parts } : null,
    });
  }

  // Recommended links (connect scan): one valid link from the new document to
  // the first other document, quotes copied verbatim from real blocks.
  if (all.includes('"fromQuote"') && /\[document [^\]<]+\]\n/.test(all)) {
    // The real document headers end their line — the instruction line's
    // literal [document <id>] does not. (The scan sends no titles.)
    const header = all.match(/\[document ([^\]<]+)\]\n/);
    const docAt = header.index;
    const newPart = all.slice(0, docAt);
    const otherId = header[1];
    const newBlocks = parseBlocks(newPart).filter((b) => b.type === "PARAGRAPH" && b.text.length > 60);
    const otherBlocks = parseBlocks(all.slice(docAt)).filter(
      (b) => b.type === "PARAGRAPH" && b.text.length > 60,
    );
    const from = newBlocks[0];
    const to = otherBlocks[0];
    if (!from || !to || !otherId) {
      console.log("[mock connect] no blocks", { from: !!from, to: !!to, otherId });
      return JSON.stringify({ links: [] });
    }
    console.log("[mock connect]", from.id, "->", otherId, to.id);
    return JSON.stringify({
      links: [
        {
          fromBlockId: from.id,
          fromQuote: from.text.slice(0, 80),
          toDocumentId: otherId,
          toBlockId: to.id,
          toQuote: to.text.slice(0, 80),
          reason: "Both passages discuss the same market-power concept.",
        },
      ],
    });
  }

  // VISUALIZE (SPEC.md §20): certain, one picture — a plain SVG the server
  // reduces and stores — so Visualize and Visualize+ run end-to-end.
  if (all.includes('"judgment"') && all.includes('"svg"')) {
    return JSON.stringify({
      judgment: { structure: "one loop", certain: true, reason: "Mock: the passage is a loop, a picture shows it." },
      visual: {
        kind: "picture",
        caption: "Mock picture of the passage",
        svg: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120" viewBox="0 0 320 120"><rect x="10" y="10" width="300" height="100" rx="12" fill="#f3e8dd" stroke="#8a5a3c"/><text x="160" y="66" text-anchor="middle" font-size="16" fill="#3b2a1e">mock picture</text></svg>',
      },
    });
  }

  // Assistant act: plan JSON with real quotes (lib/prompts/act.ts is the one
  // prompt with an "actions" key; a shared import's lists no edit actions).
  if (all.includes('"actions"')) {
    const p = paragraphs[0];
    if (!p) return JSON.stringify({ reply: "No paragraphs found.", actions: [] });
    const quote = p.text.slice(0, Math.min(48, p.text.length)).trim();
    // The matches (SPEC.md §7): with a selection, two verbatim passages from
    // paragraphs after the first, each with a why; none without a selection.
    const matches = all.includes("The reader has selected")
      ? paragraphs.slice(1, 4).map((b, i) => ({
          blockId: b.id,
          quote: b.text.slice(0, Math.min(70, b.text.length)).trim(),
          why: `Mock match ${i + 1}: this passage states the topic's claim.`,
        }))
      : [];
    return JSON.stringify({
      reply: `Mock plan: one highlight and one note. The opening claim is in [block ${p.id}].`,
      matches,
      actions: [
        {
          type: "highlight",
          blockId: p.id,
          quote,
          color: "sage",
          description: "Highlight the opening claim",
        },
        {
          type: "add_note",
          content: "QA note filed by the mock assistant.",
          sectionTitle: "Assistant QA",
          blockId: p.id,
          quote,
          description: "File a note citing the passage",
        },
      ],
    });
  }

  // Salience: spans over the first paragraphs.
  // EXTRACT (current contract): {"spans": [...]} revealing the highlighted
  // passage's topic — spans from other paragraphs, skipping the highlight.
  if (all.includes('"spans"') && all.includes("highlighted passage")) {
    const spans = paragraphs.slice(0, 3).map((b) => ({
      blockId: b.id,
      start: 0,
      end: Math.min(80, b.text.length),
    }));
    return JSON.stringify({
      spans: spans.length > 0 ? spans : [{ blockId: blocks[0]?.id ?? "x", start: 0, end: 10 }],
    });
  }

  // FIND (SPEC.md §11): the first two transcript blocks as one match.
  if (all.includes('"blockIds"') && all.includes("Their search:")) {
    const timed = blocks.filter((b) => b.type === "TRANSCRIPT").slice(0, 2);
    return JSON.stringify({
      matches: timed.length > 0 ? [{ blockIds: timed.map((b) => b.id), explanation: "Mock match: the speaker says it here." }] : [],
    });
  }

  if (all.includes('"spans"') && all.includes("salient")) {
    const spans = paragraphs.slice(0, 5).map((b) => ({
      blockId: b.id,
      start: 0,
      end: Math.min(60, b.text.length),
    }));
    return JSON.stringify({ spans: spans.length > 0 ? spans : [{ blockId: blocks[0]?.id ?? "x", start: 0, end: 10 }] });
  }

  // Extract: note into the first listed section, quoting the selection.
  if (all.includes('"quotedSpans"')) {
    const sectionMatch = all.match(/Notebook sections:\n- ([^:]+):/);
    const selMatch = all.match(/Selected passage:\n([\s\S]*?)\n\nContext after/);
    const selected = (selMatch?.[1] ?? "").trim();
    const host = blocks.find((b) => selected && b.text.includes(selected.slice(0, 40)));
    const start = host ? host.text.indexOf(selected.slice(0, 40)) : 0;
    return JSON.stringify({
      sectionId: sectionMatch?.[1] ?? "unknown",
      content: `Mock extract: ${selected.slice(0, 120) || "the selected passage"}.`,
      quotedSpans: [
        {
          blockId: host?.id ?? blocks[0]?.id ?? "x",
          start: Math.max(0, start),
          end: Math.max(1, start + Math.min(40, selected.length || 10)),
        },
      ],
    });
  }

  // COMPARE: one agreement citing a span in each document, one point only
  // the first covers.
  if (all.includes('"agreements"') && all.includes('"onlyFirst"')) {
    const headers = [...all.matchAll(/\[document ([^\]]+)\] "/g)];
    const pick = (list) => list.filter((b) => b.type === "PARAGRAPH" && b.text.length > 60)[0];
    const one = headers[0] ? pick(parseBlocks(all.slice(headers[0].index, headers[1]?.index ?? all.length))) : null;
    const two = headers[1] ? pick(parseBlocks(all.slice(headers[1].index))) : null;
    const span = (b) => ({ blockId: b.id, start: 0, end: Math.min(90, b.text.length) });
    return JSON.stringify({
      agreements: one && two ? [{ point: "Both documents treat monetization as the deciding force.", spans: [span(one), span(two)] }] : [],
      disagreements: [],
      onlyFirst: one ? [{ point: "The first document quantifies the default payments.", spans: [span(one)] }] : [],
      onlySecond: [],
    });
  }

  // ANALYZE: the three sections, in order, with one printed value and one
  // estimate, linking to a real block.
  if (all.includes("Write exactly three sections")) {
    const table = all.includes("The table's markup:");
    const cited = blocks[0] ? `[block ${blocks[0].id}]` : "the opening claim";
    return [
      "**Insights**",
      table ? "Mock table analysis: two counts, and notes outnumber pages." : "Mock chart analysis: one series rising over time.",
      table ? "- Notes outnumber pages twenty to one." : "- The share climbs every year and peaks at the end.",
      "",
      "**Quantitative**",
      table ? "- Pages: 2; Notes: 42" : "- Share at the end: ≈ 80%",
      "- Peak: ≈ 80",
      "",
      "**Linking to context**",
      `No contradiction with the document; it supports ${cited}.`,
    ].join("\n");
  }

  // Notebook tasks: no issues found.
  // Gists: the first five words of each listed note.
  // The skeleton (SPEC.md §22): every block's first eight words as its
  // line, every listed part's title as its summary, the title as the gist.
  if (all.includes('"lines"') && all.includes("Write the document's skeleton")) {
    const blocks = parseBlocks(all);
    const lines = blocks.map((b) => ({ blockId: b.id, text: b.text.split(/\s+/).slice(0, 8).join(" ") }));
    const parts = [...all.matchAll(/\[part ([^\]]+)\] "([^"]*)"/g)].map((m) => ({ blockId: m[1], summary: `About ${m[2]}.` }));
    console.log("[mock skeleton]", lines.length, "lines,", parts.length, "parts");
    return JSON.stringify({ gist: "Mock gist of the document.", parts, lines });
  }

  // Stitch, the route pass: every part named.
  if (all.includes('"parts"') && all.includes("name the parts") ) {
    const parts = [...all.matchAll(/\[part at ([A-Z]+\d+)\]/g)].map((m) => m[1]);
    console.log("[mock stitch route]", parts.length, "parts");
    return JSON.stringify({ parts });
  }

  // Contents (SPEC.md §26): every HEADING block past the first as a part,
  // and the first paragraph of a document with no headings.
  if (all.includes('"parts"') && all.includes("Write the contents of this document")) {
    const blocks = parseBlocks(all);
    const headings = blocks.filter((b, i) => b.type === "HEADING" && i > 0);
    const parts =
      headings.length > 0
        ? headings.map((b) => ({ title: b.text, blockId: b.id, level: 1 }))
        : blocks.filter((b) => b.type === "PARAGRAPH").slice(0, 1).map((b) => ({ title: "Opening", blockId: b.id, level: 1 }));
    console.log("[mock contents]", parts.length, "parts");
    return JSON.stringify({ parts });
  }

  // The intent of the words typed in the graph's box (lib/prompts/intent.ts):
  // Task for words to tidy, link, write, or remove that are not a question.
  // "tidy" is a word the box's own rules do not know, so a Task there is the
  // model's reading.
  // A command on the graph's structure (lib/prompts/structure.ts): "by year"
  // groups the documents by the year in their titles, "tree from <title>"
  // names the root, "grid" is the grid, and anything else is none.
  if (all.includes("Decide how the command wants the nodes arranged.")) {
    const command = (all.split("The command:")[1] ?? "").split("Answer with one structure.")[0].trim();
    const documents = [...all.matchAll(/^\[document ([A-Z]+)\] (.*)$/gm)].map((m) => ({ letter: m[1], title: m[2].split(" — ")[0] }));
    let answer = { structure: "none", root: null, groups: [] };
    if (/\bby (year|topic)\b/i.test(command)) {
      const byName = new Map();
      for (const d of documents) {
        const name = /2016/.test(d.title) ? "2016" : /2017/.test(d.title) ? "2017" : "Other";
        byName.set(name, [...(byName.get(name) ?? []), d.letter]);
      }
      answer = { structure: "groups", root: null, groups: [...byName].map(([name, letters]) => ({ name, documents: letters })) };
    } else if (/\btree\b/i.test(command)) {
      const named = documents.find((d) => command.toLowerCase().includes(d.title.toLowerCase()));
      answer = { structure: "tree", root: named?.letter ?? null, groups: [] };
    } else if (/\bgrid\b/i.test(command)) answer = { structure: "grid", root: null, groups: [] };
    console.log("[mock structure]", answer.structure, command.slice(0, 60));
    return JSON.stringify(answer);
  }
  if (all.includes("Say the intent of the words typed so far.")) {
    const typed = all.match(/The words typed so far \(the reader may not be done\):\n([^\n]*)/)?.[1] ?? "";
    const intent = /tidy|link|write|remove|tree|group/i.test(typed) && !/\?\s*$/.test(typed) ? "task" : "ask";
    console.log("[mock intent]", intent, typed.slice(0, 60));
    return JSON.stringify({ intent });
  }
  // Similar links (lib/prompts/similar-links.ts): one similar link in each
  // of the first four documents shown, on the second block of each, so the
  // stand-in proposes more than the route keeps.
  if (all.includes("A reader just made a link between two passages")) {
    const byDocument = new Map();
    for (const m of all.matchAll(/\[block ([A-Z]+)(\d+)\]/g)) {
      const blocks = byDocument.get(m[1]) ?? [];
      blocks.push(`${m[1]}${m[2]}`);
      byDocument.set(m[1], blocks);
    }
    const links = [...byDocument.values()].slice(0, 4).map((blocks, i) => ({
      end: i % 2 === 0 ? "from" : "to",
      blockId: blocks[1] ?? blocks[0],
      reason: `Similar point, document ${i + 1}`,
    }));
    console.log("[mock similar links]", links.length);
    return JSON.stringify({ links });
  }
  // The link title (lib/prompts/link-title.ts): a title per listed link,
  // the first five words of its first passage.
  if (all.includes('{"titles"') && all.includes("[link ")) {
    const titles = [...all.matchAll(/\[link ([^\]]+)\]\nThe passage in "[^\n]*":\n([^\n]*)/g)].map((m) => ({
      id: m[1],
      title: `Titled: ${m[2].split(/\s+/).slice(0, 5).join(" ")}`,
    }));
    console.log("[mock link titles]", titles.length);
    return JSON.stringify({ titles });
  }
  // The conversation title (lib/prompts/conversation-title.ts): a title per
  // listed conversation, by a key term of its first message, else the
  // message's first four words.
  if (all.includes('{"titles"') && all.includes("[conversation ")) {
    const TITLES = [
      [/quarterly|earnings call/i, "Quarterly call on search quality"],
      [/extract all points/i, "Points about competition"],
      [/only reason/i, "Why people stay with Google"],
      [/default/i, "Google's default payments"],
      [/tiktok/i, "TikTok's income streams"],
    ];
    const titles = [...all.matchAll(/\[conversation ([^\]]+)\]\nThe reader's first message:\n([^\n]*)/g)].map((m) => ({
      id: m[1],
      title: TITLES.find(([rx]) => rx.test(m[2]))?.[1] ?? m[2].split(/\s+/).slice(0, 4).join(" "),
    }));
    console.log("[mock conversation titles]", titles.length);
    return JSON.stringify({ titles });
  }
  if (all.includes('"gists"')) {
    const gists = [...all.matchAll(/\[note ([^\]]+)\]\n([^\n]*)/g)].map((m) => ({
      id: m[1],
      gist: m[2].split(/\s+/).slice(0, 5).join(" ").slice(0, 30),
    }));
    return JSON.stringify({ gists });
  }

  // Merge with AI: the listed notes as one note, each note's text a paragraph,
  // the target's first — what the real merge returns, minus the rewriting.
  if (all.includes('"note"') && all.includes("the one note that takes their place")) {
    const parts = [...all.matchAll(/\[note [^\]]+\]\n([\s\S]*?)(?=\n\n\[note |\n\nWrite the one note)/g)];
    return JSON.stringify({ note: parts.map((m) => m[1].trim()).filter(Boolean).join("\n\n") });
  }

  if (all.includes('"issues"')) return JSON.stringify({ issues: [] });

  // Save as note (SPEC.md §7): one note — a title, a point, the first
  // block's words as its quote.
  if (all.includes("Organize the answer into one note")) {
    const quote = (blocks[0]?.text ?? "").split(/(?<=[.!?])\s/)[0].slice(0, 200);
    const sectionId = all.match(/Where the note goes: section (\S+)/)?.[1];
    return JSON.stringify({
      notes: [
        {
          content: `# Mock organized note\n\n## The key point\n\nThe answer's reasoning, kept.${quote ? `\n\n> ${quote}` : ""}`,
          sectionId,
          quotes: quote && blocks[0] ? [{ blockId: blocks[0].id, quote }] : [],
        },
      ],
    });
  }

  // The note's assistant (SPEC.md §6): a question gets a reply; a change
  // gets the note back with one line added and one made-up quote, which the
  // route's quote check takes out.
  if (all.includes("The reader has a note open and asks the assistant about it.")) {
    const note = all.match(/=== note ===\n([\s\S]*?)\n=== end of note ===/)?.[1] ?? "";
    const message = all.match(/^Message: (.*)$/m)?.[1] ?? "";
    if (!/\b(group|organize|shorten|rewrite|add|make)\b/i.test(message)) {
      return JSON.stringify({ reply: `Mock answer about the note: it says ${note.split("\n")[0].slice(0, 60)}.`, content: null });
    }
    return JSON.stringify({
      reply: "Grouped the points under one theme and kept every quote.",
      content: `${note.trim()}\n\n## Mock theme\n\n- The point, grouped.\n\n> Seriousness is the mask every philosopher wears in public.`,
    });
  }

  // Ingest core pass: keep ranges around everything that does not look like page
  // chrome — bracketed chrome, footer link words, copyright lines. Exercises the
  // range apply path end-to-end.
  if (all.includes('"ranges"')) {
    const junkRe =
      /^(\[ .{0,40} \]|Discover:?|About:?|Social:?|Home|Company|Careers|News|Contact|Research|YouTube|LinkedIn|Twitter|Instagram|Policy|Terms.*|Privacy.*|©.*|Our research straight to your inbox\.?)$/;
    const keep = [];
    const lineRe = /^\[(\d+)\] (\w+): (.*)$/gm;
    let m;
    while ((m = lineRe.exec(all))) {
      if (!junkRe.test(m[3].trim())) keep.push(Number(m[1]));
    }
    const ranges = [];
    for (const i of keep) {
      const last = ranges[ranges.length - 1];
      if (last && i === last.end + 1) last.end = i;
      else ranges.push({ start: i, end: i });
    }
    return JSON.stringify({ ranges });
  }

  // Ingest structure pass: drop placeholder junk the way the real model would —
  // blocks that are nothing but a bare number, an unhydrated counter value, or
  // bracketed chrome. Exercises the ops apply path end-to-end.
  if (all.includes('"ops"')) {
    const ops = [];
    const lineRe = /^\[(\d+)\] (\w+): (.*)$/gm;
    let m;
    while ((m = lineRe.exec(all))) {
      const text = m[3].trim();
      if (
        /^(0|0\.0M|[\d,.]+\+?)$/.test(text) ||
        /^\[ .{0,40} \]$/.test(text) ||
        /^Category:/.test(text)
      ) {
        ops.push({ index: Number(m[1]), action: "drop" });
      }
    }
    return JSON.stringify({ ops });
  }

  // Define (SPEC.md §6): one word, its meaning in its sentence. The word
  // rides back in the answer, so a check can see it arrived.
  // The pasted article's tidy pass (lib/parse/tidy-paste.ts): the paste's
  // lines without the page's furniture, the first as the title, a "By"
  // line as the byline, a short line without a full stop as a heading, the
  // rest joined into paragraphs at sentence ends.
  if (all.includes("You turn text a reader pasted from a web page into the article as Markdown.")) {
    const paste = all.match(/<paste>\n([\s\S]*?)\n<\/paste>/)?.[1] ?? "";
    const junk = /^(home|subscribe|sign in|we use cookies|related:|comments|share|menu|newsletter)/i;
    const lines = paste.split("\n").map((l) => l.trim()).filter((l) => l && !junk.test(l));
    const out = [];
    let first = true;
    let para = [];
    const flush = () => {
      if (para.length) out.push(para.join(" "), "");
      para = [];
    };
    for (const l of lines) {
      if (first) {
        out.push(`# ${l}`, "");
        first = false;
        continue;
      }
      if (/^by /i.test(l)) {
        flush();
        out.push(l, "");
        continue;
      }
      if (l.length < 40 && !/[.!?]$/.test(l)) {
        flush();
        out.push(`## ${l}`, "");
        continue;
      }
      para.push(l);
      if (/[.!?]$/.test(l)) flush();
    }
    flush();
    return JSON.stringify({ markdown: out.join("\n").trim() });
  }

  if (all.includes("Define the selected word for this reader")) {
    const word = all.match(/Selected word:\n([^\n]+)/)?.[1]?.trim() ?? "";
    return `Mock definition of ${word}: its meaning in this sentence, in plain words.`;
  }

  // Simplify with source markers: one plain sentence per numbered original.
  if (all.includes("source marker")) {
    const nums = [...all.matchAll(/^\[(\d+)\] /gm)].map((x) => Number(x[1]));
    const count = nums.length > 0 ? Math.max(...nums) : 1;
    const parts = [];
    for (let i = 1; i <= count; i++) parts.push(`Mock plain sentence ${i}. [[${i}]]`);
    return parts.join(" ");
  }

  // EXPLAIN / SIMPLIFY / ask: plain prose, citing a real block tag. Asked
  // for the connection to the reader's work, the first annotation the
  // context tags (else the first note) is named.
  const cited = blocks[0] ? ` See [block ${blocks[0].id}] for the setup.` : "";
  const tagged =
    all.match(/\[note ([a-z0-9]+)\] (?:comment|highlight|explanation|analysis|simplified rewrite)/)?.[1] ??
    all.match(/\[note ([a-z0-9]+)\]/)?.[1];
  const connection =
    all.includes("Connection to previous work:") && tagged
      ? `\n\n**Connection to your work:** your earlier remark [note ${tagged}] asks the question this passage answers.`
      : "";
  return `Mock response: this passage sets out the core claim in plain terms, with the key figure restated for the reader's purpose.${cited}${connection}`;
}

const WEB_SOURCE = { url: "https://example.com/mock-source", title: "Mock web source" };

// The Formula API's declaration of the official web-search tool, and its run.
const WEB_SEARCH_TOOLS = {
  object: "list",
  tools: [
    {
      type: "function",
      function: {
        name: "web_search",
        description: "Search the web for information",
        parameters: {
          type: "object",
          properties: { query: { description: "What to search for", type: "string" } },
          required: ["query"],
        },
      },
    },
  ],
};

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("bad json"));
      }
    });
  });
}

const usage = () => ({ prompt_tokens: 100, completion_tokens: 50, total_tokens: 150, cached_tokens: 0 });

// QA failure modes, by env. MOCK_KIMI_FAIL=401 answers every chat call with
// Moonshot's invalid-key error. MOCK_KIMI_FAIL=length streams reasoning alone
// and ends with finish_reason length: the output budget spent before the
// answer. MOCK_KIMI_DELAY_MS holds the first content delta that long: Kimi
// K3's silent reasoning, the text stream heartbeat's case; a JSON call's
// whole answer that long, the deadline's case.
const FAIL = process.env.MOCK_KIMI_FAIL ?? "";
const DELAY_MS = Number(process.env.MOCK_KIMI_DELAY_MS ?? 0);
// MOCK_CLAUDE_PAUSE=done|pending: a Claude call with the web search pauses its turn (anthropicMessage).
const PAUSE = process.env.MOCK_CLAUDE_PAUSE ?? "";
const PAUSE_LINE = "I'll check the document's proof against standard sources, then write the full explanation.";
const REASONING = "The mock reasons until the output budget is spent.";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function chatCompletion(body, res) {
  if (FAIL === "401") {
    res.writeHead(401, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        error: { message: "Invalid Authentication", type: "invalid_authentication_error" },
      }),
    );
    return;
  }
  const all = (body.messages ?? []).map((m) => textOf(m.content)).join("\n");
  // Web access (SPEC.md §7): with the web_search tool declared, the first
  // answer is one tool call; once its result is in the messages, the answer
  // cites the source the way the prompt asks — a link in the text and a Web
  // sources list at the end.
  const webSearch = (body.tools ?? []).some((t) => t.function?.name === "web_search");
  const searched = (body.messages ?? []).some((m) => m.role === "tool");
  const toolCall =
    webSearch && !searched
      ? { id: "web_search:0", type: "function", function: { name: "web_search", arguments: JSON.stringify({ query: "mock verification" }) } }
      : null;
  const text = toolCall
    ? ""
    : searched && !buildResponse(all).trimStart().startsWith("{")
      ? `${buildResponse(all)} The web agrees ([${WEB_SOURCE.title}](${WEB_SOURCE.url})).\n\n**Web sources**\n- [${WEB_SOURCE.title}](${WEB_SOURCE.url})`
      : buildResponse(all);
  const finish = FAIL === "length" ? "length" : toolCall ? "tool_calls" : "stop";

  if (body.stream) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const chunk = (delta, finish_reason = null, extra = {}) =>
      res.write(
        `data: ${JSON.stringify({
          id: "chatcmpl-mock",
          object: "chat.completion.chunk",
          created: 1,
          model: body.model,
          choices: [{ index: 0, delta, finish_reason }],
          ...extra,
        })}\n\n`,
      );
    chunk({ role: "assistant", content: "" });
    if (DELAY_MS) await sleep(DELAY_MS);
    if (FAIL === "length") {
      chunk({ reasoning_content: REASONING });
    } else if (toolCall) {
      chunk({ tool_calls: [{ index: 0, ...toolCall }] });
    } else {
      for (let i = 0; i < text.length; i += 40) chunk({ content: text.slice(i, i + 40) });
    }
    chunk({}, finish);
    if (body.stream_options?.include_usage) {
      res.write(
        `data: ${JSON.stringify({ id: "chatcmpl-mock", object: "chat.completion.chunk", created: 1, model: body.model, choices: [], usage: usage() })}\n\n`,
      );
    }
    res.write("data: [DONE]\n\n");
    res.end();
    return;
  }

  if (DELAY_MS) await sleep(DELAY_MS);
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      id: "chatcmpl-mock",
      object: "chat.completion",
      created: 1,
      model: body.model,
      choices: [
        {
          index: 0,
          message:
            FAIL === "length"
              ? { role: "assistant", content: "", reasoning_content: REASONING }
              : toolCall
                ? { role: "assistant", content: null, tool_calls: [toolCall] }
                : { role: "assistant", content: text },
          finish_reason: finish,
        },
      ],
      usage: usage(),
    }),
  );
}

// The import's model (lib/claude.ts) speaks Anthropic's Messages API: the
// same prompt sniffing, in the Messages response shape.
async function anthropicMessage(body, res) {
  const all = [textOf(body.system), ...(body.messages ?? []).map((m) => textOf(m.content))].join(
    "\n",
  );
  const text = buildResponse(all);
  const usage = {
    input_tokens: 100,
    output_tokens: 50,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };

  if (body.stream) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send("message_start", {
      type: "message_start",
      message: {
        id: "msg_mock",
        type: "message",
        role: "assistant",
        model: body.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage,
      },
    });
    // MOCK_CLAUDE_PAUSE: a call that carries Claude's web search stops as the
    // API stops a turn whose server tool ran long: an opening line, the
    // search, and stop_reason "pause_turn". "done" pauses after the search's
    // result; "pending" pauses before it, and the next call opens with it.
    // The call that continues the turn (its last message is the assistant's)
    // answers as usual.
    const searches = (body.tools ?? []).some((tool) => String(tool.type ?? "").startsWith("web_search"));
    const last = (body.messages ?? []).filter((m) => m.role !== "system").at(-1);
    const SEARCH_RESULT = {
      type: "web_search_tool_result",
      tool_use_id: "srvtoolu_mock",
      content: [
        {
          type: "web_search_result",
          url: "https://example.com/cayley",
          title: "Cayley's theorem",
          encrypted_content: "mock",
          page_age: null,
        },
      ],
    };
    if (PAUSE && searches && last?.role !== "assistant") {
      const block = (index, content_block, delta) => {
        send("content_block_start", { type: "content_block_start", index, content_block });
        if (delta) send("content_block_delta", { type: "content_block_delta", index, delta });
        send("content_block_stop", { type: "content_block_stop", index });
      };
      block(0, { type: "text", text: "" }, { type: "text_delta", text: PAUSE_LINE });
      block(
        1,
        { type: "server_tool_use", id: "srvtoolu_mock", name: "web_search", input: {} },
        { type: "input_json_delta", partial_json: JSON.stringify({ query: "Cayley's theorem proof" }) },
      );
      if (PAUSE !== "pending") block(2, SEARCH_RESULT, null);
      send("message_delta", {
        type: "message_delta",
        delta: { stop_reason: "pause_turn", stop_sequence: null },
        usage: { output_tokens: 20 },
      });
      send("message_stop", { type: "message_stop" });
      res.end();
      console.log("[mock claude] paused the turn");
      return;
    }
    let first = 0;
    if (PAUSE === "pending" && searches && last?.role === "assistant") {
      send("content_block_start", { type: "content_block_start", index: 0, content_block: SEARCH_RESULT });
      send("content_block_stop", { type: "content_block_stop", index: 0 });
      first = 1;
    }
    send("content_block_start", {
      type: "content_block_start",
      index: first,
      content_block: { type: "text", text: "" },
    });
    if (DELAY_MS) await sleep(DELAY_MS);
    for (let i = 0; i < text.length; i += 40) {
      send("content_block_delta", {
        type: "content_block_delta",
        index: first,
        delta: { type: "text_delta", text: text.slice(i, i + 40) },
      });
    }
    send("content_block_stop", { type: "content_block_stop", index: first });
    send("message_delta", {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 50 },
    });
    send("message_stop", { type: "message_stop" });
    res.end();
    return;
  }

  if (DELAY_MS) await sleep(DELAY_MS);
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      id: "msg_mock",
      type: "message",
      role: "assistant",
      model: body.model,
      content: [{ type: "text", text }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage,
    }),
  );
}

const server = http.createServer(async (req, res) => {
  const url = req.url ?? "";
  if (req.method === "GET" && url.includes("/formulas/") && url.endsWith("/tools")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(WEB_SEARCH_TOOLS));
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(404).end("not found");
    return;
  }
  let body;
  try {
    body = await readJson(req);
  } catch {
    res.writeHead(400).end("bad json");
    return;
  }
  if (url.includes("/formulas/") && url.endsWith("/fibers")) {
    // The run of one search: web-search is protected, so its result is
    // encrypted for the model alone.
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: "fiber-mock",
        object: "fiber",
        status: "succeeded",
        context: {
          input: JSON.stringify(body),
          encrypted_output: "----MOONSHOT ENCRYPTED BEGIN----mock----MOONSHOT ENCRYPTED END----",
        },
        formula: "moonshot/web-search:latest",
      }),
    );
    return;
  }
  if (url.includes("/chat/completions")) {
    await chatCompletion(body, res);
    return;
  }
  if (url.includes("/messages")) {
    anthropicMessage(body, res);
    return;
  }
  res.writeHead(404).end("not found");
});

server.listen(PORT, () => console.log(`mock kimi and claude on :${PORT}`));
