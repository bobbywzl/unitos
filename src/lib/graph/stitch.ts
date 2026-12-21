import type { ModelMessage } from "ai";
import { z } from "zod";
import { matchInText } from "@/lib/anchors/match";
import { bumpNotebook } from "@/lib/collab";
import { db } from "@/lib/db";
import { giveGeneratedRichText } from "@/lib/docs/generated";
import {
  STITCH_EFFORT,
  STITCH_GROUP_CONCURRENCY,
  STITCH_GROUPED_MAX,
  STITCH_MAX_OUTPUT_TOKENS,
  STITCH_ROUTE_EFFORT,
  STITCH_SELECT_EFFORT,
  STITCH_SELECT_MAX_OUTPUT_TOKENS,
  STITCH_SELECTED_BUDGET,
  STITCH_SKELETON_BUDGET,
  STITCH_SKELETON_GROUP,
  STITCH_WHOLE_THRESHOLD,
} from "@/lib/derive/config";
import { loadProfile, pageNames, renderBlockLines } from "@/lib/derive/context";
import { callForJson } from "@/lib/derive/json-call";
import type { Lang } from "@/lib/i18n/config";
import { translate } from "@/lib/i18n/dictionaries";
import { featureCall } from "@/lib/feature-models";
import { attachDocument } from "@/lib/parse/attach";
import { parseMarkdown } from "@/lib/parse/markdown";
import { PARSER_VERSION, type ParsedBlock } from "@/lib/parse/types";
import { ensureSkeleton, type Skeleton } from "@/lib/graph/skeleton";
import { jevRouteParts, jevSelectLines } from "@/lib/graph/stitch-jev";
import { jevEnabled, mapLimit } from "@/lib/jev";
import { rank } from "@/lib/graph/rank";
import {
  STITCH_LINK_LIST_MAX,
  STITCH_LINK_QUOTE_MAX,
  STITCH_LINKS_MAX,
  STITCH_LINKS_PER_PART,
  STITCH_LINKS_PER_PASSAGE,
  STITCH_SOURCES_PER_PART,
  STITCH_NOTE_LIST_MAX,
  STITCH_NOTE_TEXT_MAX,
} from "@/lib/graph/stitch-limits";
import { noteEnd } from "@/lib/links/note-end";
import { projectLinkEnds } from "@/lib/links/project-ends";
import { stitchPrompt, stitchRoutePrompt, stitchSelectPrompt, type StitchDocumentCtx } from "@/lib/prompts/stitch";
import type { LinkEndChoice, StitchDocument, StitchRemoval, StitchResult } from "@/lib/types";
import { transcriptIsStale } from "@/lib/video/types";

// Stitch (SPEC.md §22): one command over the project's documents, from the
// graph — the documents the reader selected in the graph, or every attached
// document when none is selected. The documents are read through their
// skeletons (lib/graph/skeleton.ts): one line per block at a tenth of the
// length, so the cost of finding the blocks a command needs scales with
// the skeletons, not the text. Up to three passes. The select pass reads
// every skeleton in one call — byte-identical from turn to turn for the
// same documents, so the prefix caches — and names the blocks the command
// needs. When the skeletons together run past STITCH_SKELETON_BUDGET, a
// route pass first reads only the documents' gists and part summaries and
// names the parts, the select pass reads those parts' lines, and when
// they still run past the budget the lines are ranked against the command
// (lib/graph/rank.ts) and cut to it. The answer pass reads the picked
// blocks' real text, in document order with the gaps declared, and answers
// in its reply; it makes links or a generated document only when the
// command asks for them (`asked`, and for links the reader's own words:
// commandNamesLinks). Documents under
// STITCH_WHOLE_THRESHOLD together skip the reading passes: the answer pass
// reads them whole.
// With Jev configured (lib/jev.ts, TYPESAFE_API_KEY) the route and select
// passes are Jev's (lib/graph/stitch-jev.ts): one calibrated yes/no per
// part and per skeleton line, every line of every document read getting
// its own decision, in small parallel calls. A Jev pass that fails falls
// back to the GLM pass below, so the command always runs.
// The model reads and writes short block aliases, never the stored ids: the
// document's letter and the block's number in it (A1, B12), so a pick of 400
// blocks is a few hundred tokens rather than thousands, a range (B10-B15)
// names consecutive blocks at once, and an alias is copied right far more
// often than a 25-character id. Every alias resolves to the stored block
// here, and the reply's [block …] tags are rewritten to the stored ids
// before the reply leaves.
// A video or audio document reads as its transcript lines and a handwritten
// document as its converted text; a document with nothing to read is
// declared as such to the model, with the reason. The result says what was
// read of every document (StitchDocument), so the reader sees which
// documents the answer rests on and why one was not read. With fewer than
// two documents read the command does not run.
// Every block alias and every quote resolves against the real block text
// before anything is stored: a quote the model did not copy verbatim falls
// back to its whole block, and an alias that names no block drops. Links land
// as recommended links — the reader approves everything (SPEC.md §1). A
// generated document is a real document of the project
// (Document.generatedCommand), every quote part a verbatim passage of a
// document read, every part linked back to the block it came from.

const MAX_SELECTED = 400; // blocks the select pass may name
const MAX_ROUTED = 80; // parts the route pass may name
const MAX_LINKS = STITCH_LINKS_MAX;
const MAX_PARTS = 200;
const MAX_HISTORY = 20;
// The reply is the answer itself for a command to extract or find (every
// point with its block), so it has room for that: about 1,200 words asked
// for, and no run fails on a reply somewhat past it.
const STITCH_REPLY_MAX = 30_000;

const quote = z.string().max(2_000).optional();
const sourceSchema = z.object({ blockId: z.string().min(1), quote });
const partSchema = z.discriminatedUnion("kind", [
  // level: 2 opens a section, 3 a stage inside a section (the command's
  // structure, lib/prompts/stitch.ts). Any other value reads as 2.
  z.object({ kind: z.literal("heading"), text: z.string().min(1).max(300), level: z.number().optional() }),
  z.object({ kind: z.literal("quote"), blockId: z.string().min(1), quote }),
  z.object({
    kind: z.literal("text"),
    markdown: z.string().min(1).max(20_000),
    sources: z.array(sourceSchema).max(8).default([]),
  }),
]);
const selectSchema = z.object({
  blockIds: z.array(z.string().min(1)).max(MAX_SELECTED * 2).default([]),
});
const routeSchema = z.object({
  parts: z.array(z.string().min(1)).max(MAX_ROUTED * 2).default([]),
});
const outputSchema = z.object({
  // What the command asks Stitch to make, decided before anything is
  // written. Absent reads as nothing asked: no link and no page is stored
  // on an answer that does not say the reader asked for one.
  asked: z
    .object({ links: z.boolean().default(false), page: z.boolean().default(false), remove: z.boolean().default(false) })
    .default({ links: false, page: false, remove: false }),
  reply: z.string().max(STITCH_REPLY_MAX).default(""),
  links: z
    .array(
      // An end is a block (blockId, with a quote of it) or an annotation or
      // a note (noteId, its [note N…] alias). A link with neither at an end
      // is dropped when the links are stored.
      z.object({
        fromBlockId: z.string().max(80).nullish(),
        fromNoteId: z.string().max(40).nullish(),
        fromQuote: quote,
        toBlockId: z.string().max(80).nullish(),
        toNoteId: z.string().max(40).nullish(),
        toQuote: quote,
        reason: z.string().min(1).max(600),
      }),
    )
    .max(48)
    .default([]),
  // The links the command asks to remove, by their [link L…] alias.
  removeLinks: z
    .array(z.object({ linkId: z.string().min(1).max(40), reason: z.string().max(600).default("") }))
    .max(STITCH_LINK_LIST_MAX)
    .default([]),
  document: z
    .object({ title: z.string().min(1).max(200), parts: z.array(partSchema).max(400) })
    .nullable()
    .default(null),
});

export type StitchTurn = { role: "user" | "assistant"; content: string };

/** One readable block of a doc: its stored id, and the alias the model
    reads it under (the document's letter and the block's number, B12). */
type DocBlock = { id: string; alias: string; type: string; text: string; documentId: string };

type Resolved = {
  blockId: string;
  documentId: string;
  startOffset: number;
  endOffset: number;
  quotedText: string;
  prefix: string;
  suffix: string;
};

function resolvedAt(block: DocBlock, start: number, end: number): Resolved {
  return {
    blockId: block.id,
    documentId: block.documentId,
    startOffset: start,
    endOffset: end,
    quotedText: block.text.slice(start, end),
    prefix: block.text.slice(Math.max(0, start - 32), start),
    suffix: block.text.slice(end, end + 32),
  };
}

// The quote in this block: exact first, then the whitespace-tolerant match.
function findIn(block: DocBlock, text: string): Resolved | null {
  const at = block.text.indexOf(text);
  const hit =
    at !== -1
      ? { start: at, end: at + text.length }
      : matchInText(block.text, { quotedText: text, prefix: "", suffix: "" });
  if (!hit || hit.end <= hit.start) return null;
  return resolvedAt(block, hit.start, hit.end);
}

/** A quote against the blocks: in the named block first; then, when the
    model named the wrong block, exact in any block; then the named block
    whole — a quote that was not copied verbatim still points at real text.
    No quote is the named block whole. Null when the alias names no block.
    blockByRef: every block under its alias (lib/graph/stitch.ts documentLetter)
    and under its stored id, so either form the model writes resolves. */
export function resolveQuote(
  blockByRef: Map<string, DocBlock>,
  blockId: string,
  text: string | undefined,
): Resolved | null {
  const ref = blockId.trim();
  const named = blockByRef.get(ref) ?? blockByRef.get(ref.toUpperCase());
  if (!named) return null;
  const wanted = text?.trim() ?? "";
  if (!wanted || !named.text.trim()) return resolvedAt(named, 0, named.text.length);
  const inNamed = findIn(named, wanted);
  if (inNamed) return inNamed;
  if (wanted.length >= 20) {
    for (const block of blockByRef.values()) {
      const at = block.text.indexOf(wanted);
      if (at !== -1) return resolvedAt(block, at, at + wanted.length);
    }
  }
  return resolvedAt(named, 0, named.text.length);
}

/** The documents Stitch reads, with their blocks, and the state of each
    document's transcript or conversion: the attached documents of the
    project, in attach order — the ones named by documentIds when given,
    every one otherwise. An id that names no attached document is
    skipped. */
export async function loadDocuments(notebookId: string, documentIds: string[] | null) {
  const rows = await db.notebookDocument.findMany({
    where: {
      notebookId,
      ...(documentIds ? { documentId: { in: documentIds } } : {}),
    },
    orderBy: { document: { createdAt: "asc" } },
    include: {
      document: {
        select: {
          id: true,
          title: true,
          skeleton: true,
          handwritten: true,
          importRev: true,
          pageLabels: true,
          conversionStatus: true,
          conversionError: true,
          video: {
            select: {
              mimeType: true,
              transcriptStatus: true,
              transcriptError: true,
              transcriptStartedAt: true,
            },
          },
          blocks: {
            orderBy: { order: "asc" },
            select: { id: true, type: true, text: true, startTime: true, endTime: true, cell: true, page: true },
          },
        },
      },
    },
  });
  return rows.map((r) => r.document);
}

type Doc = Awaited<ReturnType<typeof loadDocuments>>[number];

/** The document's letter, by its place among the documents read: A to Z, then AA,
    AB, … — the document tag the model reads, and the first part of every
    block alias of the doc. */
export function documentLetter(index: number): string {
  let n = index;
  let letters = "";
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
}

// The blocks of a document the model can read: blocks with text. The VIDEO
// block holds the title and a PAGE block its page number — neither is
// content — so a video or audio document reads as its transcript lines and a
// handwritten document as its converted text.
function readableBlocks(doc: Doc): Doc["blocks"] {
  return doc.blocks.filter(
    (b) => b.type !== "VIDEO" && b.type !== "PAGE" && b.text.trim().length > 0,
  );
}

/** The document's readable blocks under their aliases, in reading order. */
function docBlocks(doc: Doc, letter: string): DocBlock[] {
  return readableBlocks(doc).map((b, i) => ({
    id: b.id,
    alias: `${letter}${i + 1}`,
    type: b.type,
    text: b.text,
    documentId: doc.id,
  }));
}

function docKind(doc: Doc): StitchDocument["kind"] {
  if (doc.video) return doc.video.mimeType?.startsWith("audio/") ? "audio" : "video";
  return doc.handwritten ? "handwritten" : "text";
}

// Why a document has nothing to read: its transcript or its conversion has
// not landed, or the document holds no text. detail is the stored error.
function emptyReason(doc: Doc): Pick<StitchDocument, "reason" | "detail"> {
  if (doc.video) {
    switch (doc.video.transcriptStatus) {
      case "PENDING":
        return {
          reason: transcriptIsStale("PENDING", doc.video.transcriptStartedAt)
            ? "transcriptStale"
            : "transcriptPending",
          detail: null,
        };
      case "FAILED":
        return { reason: "transcriptFailed", detail: doc.video.transcriptError };
      case "NONE":
        return { reason: "transcriptNone", detail: null };
      case "READY":
        return { reason: "noText", detail: null };
    }
  }
  if (doc.handwritten) {
    switch (doc.conversionStatus) {
      case "PENDING":
        return { reason: "conversionPending", detail: null };
      case "FAILED":
        return { reason: "conversionFailed", detail: doc.conversionError };
      case "READY":
        return { reason: "noText", detail: null };
      case "NONE":
      case "OFF":
        return { reason: "conversionNone", detail: null };
    }
  }
  return { reason: "noText", detail: null };
}

// The reason as the model reads it, in the system message and the prompt.
const EMPTY_NOTE: Record<NonNullable<StitchDocument["reason"]>, string> = {
  transcriptPending: "its transcript is still being written",
  transcriptStale: "its last transcription run did not finish",
  transcriptFailed: "its transcription failed",
  transcriptNone: "it has no transcript yet",
  conversionPending: "its conversion to text is still running",
  conversionFailed: "its conversion to text failed",
  conversionNone: "it is handwritten and not converted to text yet",
  noText: "it holds no text",
};

const UNIT: Record<StitchDocument["kind"], string> = {
  text: "blocks",
  video: "transcript lines",
  audio: "transcript lines",
  handwritten: "converted blocks",
};

/** One document's coverage as the prompt states it beside the document's title. */
export function coverageNote(m: StitchDocument): string {
  switch (m.status) {
    case "read":
      return `${m.kind}, ${m.blocks} ${UNIT[m.kind]} read`;
    case "empty":
      return `${m.kind}, not read: ${EMPTY_NOTE[m.reason ?? "noText"]}`;
  }
}

const CONTEXT_HEAD = [
  "You assist a reader working across the documents of a project.",
  "Each document starts with its letter as [document <letter>]; each block starts with its alias as [block <alias>]: the document's letter and the block's number in it, in reading order (A1, A2, B1). Aliases are unique across all docs. Reference blocks by alias exactly as given.",
  "A video or audio document is its transcript: every line is a TRANSCRIPT block tagged with its seconds. A document marked (nothing to read: …) has no text here: never cite it and never guess what it says.",
  "",
];

function emptySection(letter: string, doc: Doc, reason: StitchDocument["reason"]): string {
  return `[document ${letter}] "${doc.title}"\n(nothing to read: ${EMPTY_NOTE[reason ?? "noText"]})`;
}

/** One document's readable blocks as the model reads them: the stored block
    lines under their aliases. */
function aliasedLines(blocks: DocBlock[], doc: Doc): string {
  const stored = new Map(doc.blocks.map((b) => [b.id, b]));
  return renderBlockLines(
    blocks.flatMap((b) => {
      const row = stored.get(b.id);
      return row ? [{ ...row, id: b.alias }] : [];
    }),
    pageNames(doc),
  );
}

/** One document read: its letter, its blocks under their
    aliases, what went into its rendering (coverage), and the rendering
    itself — the document whole, cut at a block boundary past the document's
    budget, or declared with the reason it has nothing to read. The
    rendering is byte-identical from turn to turn, so the select pass's
    prefix caches per doc. */
type Rendered = {
  letter: string;
  doc: Doc;
  blocks: DocBlock[];
  coverage: StitchDocument;
  section: string;
};

function renderDocument(doc: Doc, index: number): Rendered {
  const letter = documentLetter(index);
  const kind = docKind(doc);
  const blocks = docBlocks(doc, letter);
  const base = { id: doc.id, title: doc.title, kind, total: blocks.length };
  if (blocks.length === 0) {
    const empty = emptyReason(doc);
    return {
      letter,
      doc,
      blocks,
      coverage: { ...base, status: "empty", blocks: 0, ...empty },
      section: emptySection(letter, doc, empty.reason),
    };
  }
  return {
    letter,
    doc,
    blocks,
    coverage: { ...base, status: "read", blocks: blocks.length, reason: null, detail: null },
    section: `[document ${letter}] "${doc.title}"\n${aliasedLines(blocks, doc)}`,
  };
}

/** Every document rendered, in order. length: the chars of document text. */
function renderDocuments(docs: Doc[]): { rendered: Rendered[]; length: number } {
  const rendered = docs.map((doc, index) => renderDocument(doc, index));
  return { rendered, length: rendered.reduce((sum, r) => sum + r.section.length, 0) };
}

/** Every document whole, as one system message: what the answer pass reads
    when the documents are short enough to skip the select pass. */
/** Every document whole as one system message. */
export function wholeSystem(rendered: Rendered[]): string {
  return [...CONTEXT_HEAD, "Every document follows.", "", rendered.map((r) => r.section).join("\n\n")].join("\n");
}

/** The selected blocks as one system message: every document in order, its
    header saying how many of its blocks are shown, the blocks in reading
    order, a gap between two shown blocks declared. A document with nothing
    to read is declared with its reason, as in the whole rendering. */
export function selectedSystem(rendered: Rendered[], selected: Set<string>): string {
  const sections: string[] = [];
  for (const r of rendered) {
    if (r.coverage.status === "empty") {
      sections.push(r.section);
      continue;
    }
    const shown = r.blocks.filter((b) => selected.has(b.alias));
    const header = `[document ${r.letter}] "${r.doc.title}" (${shown.length} of ${r.blocks.length} blocks shown)`;
    if (shown.length === 0) {
      sections.push(header);
      continue;
    }
    const lines: string[] = [];
    let last = -1;
    for (const block of shown) {
      const at = r.blocks.indexOf(block);
      if (last !== -1 && at - last > 1) lines.push(`(${at - last - 1} blocks not shown)`);
      lines.push(aliasedLines([block], r.doc));
      last = at;
    }
    sections.push(`${header}\n${lines.join("\n\n")}`);
  }
  return [...CONTEXT_HEAD, "The blocks a first read picked for the command follow.", "", sections.join("\n\n")].join("\n");
}

// ── The skeletons as the reading passes see them ─────────────────────────

export type SkeletonLineView = { alias: string; text: string; partAlias: string | null };
export type SkeletonPartView = { alias: string; title: string; summary: string };
export type SkeletonView = {
  r: Rendered;
  gist: string;
  parts: SkeletonPartView[];
  lines: SkeletonLineView[];
};

/** A document's skeleton under its aliases: every line keyed by the alias
    of its block, every part by the alias of its first block, and each line
    under the part it falls in. */
function skeletonView(r: Rendered, skeleton: Skeleton): SkeletonView {
  const aliasOf = new Map(r.blocks.map((b) => [b.id, b.alias]));
  const parts = skeleton.parts.flatMap((p) => {
    const alias = aliasOf.get(p.blockId);
    return alias ? [{ alias, title: p.title, summary: p.summary }] : [];
  });
  const partStarts = new Set(parts.map((p) => p.alias));
  let partAlias: string | null = null;
  const lines = skeleton.lines.flatMap((l) => {
    const alias = aliasOf.get(l.blockId);
    if (!alias) return [];
    if (partStarts.has(alias)) partAlias = alias;
    return [{ alias, text: l.text, partAlias }];
  });
  return { r, gist: skeleton.gist, parts, lines };
}

const lineCost = (l: SkeletonLineView) => l.text.length + l.alias.length + 12;

/** The route pass's system message: every document's gist and part
    summaries, no lines. */
function routeSystem(views: SkeletonView[], rendered: Rendered[]): string {
  const byLetter = new Map(views.map((v) => [v.r.letter, v]));
  const sections = rendered.map((r) => {
    const v = byLetter.get(r.letter);
    if (!v) return r.section;
    const head = `[document ${r.letter}] "${r.doc.title}"${v.gist ? `\ngist: ${v.gist}` : ""}`;
    const parts =
      v.parts.length > 0
        ? v.parts.map((p) => `[part at ${p.alias}] "${p.title}"${p.summary ? `: ${p.summary}` : ""}`).join("\n")
        : "(one part: the whole document)";
    return `${head}\n${parts}`;
  });
  return [
    ...CONTEXT_HEAD,
    "Each document's gist and the summary of each of its parts follow. A part is tagged [part at <alias>] with the alias of its first block.",
    "",
    sections.join("\n\n"),
  ].join("\n");
}

/** The select pass's system message: every document's skeleton lines, or
    the lines in `shown` (a gap between two shown lines declared), each
    part's summary above its first shown line. Byte-identical from turn to
    turn when every line is shown. */
function skeletonSystem(views: SkeletonView[], rendered: Rendered[], shown: Set<string> | null): string {
  const byLetter = new Map(views.map((v) => [v.r.letter, v]));
  const sections = rendered.map((r) => {
    const v = byLetter.get(r.letter);
    if (!v) return r.section;
    const lines = shown ? v.lines.filter((l) => shown.has(l.alias)) : v.lines;
    const header = shown
      ? `[document ${r.letter}] "${r.doc.title}" (${lines.length} of ${v.lines.length} skeleton lines shown)`
      : `[document ${r.letter}] "${r.doc.title}"`;
    const out: string[] = [header];
    if (v.gist) out.push(`gist: ${v.gist}`);
    const partOf = new Map(v.parts.map((p) => [p.alias, p]));
    let lastIndex = -1;
    let lastPart: string | null = null;
    for (const line of lines) {
      const at = v.lines.indexOf(line);
      if (lastIndex !== -1 && at - lastIndex > 1) out.push(`(${at - lastIndex - 1} lines not shown)`);
      if (line.partAlias && line.partAlias !== lastPart) {
        const p = partOf.get(line.partAlias);
        if (p) out.push(`[part at ${p.alias}] "${p.title}"${p.summary ? `: ${p.summary}` : ""}`);
        lastPart = line.partAlias;
      }
      out.push(`[block ${line.alias}] ${line.text}`);
      lastIndex = at;
    }
    if (lines.length === 0) out.push("(no lines shown)");
    return out.join("\n");
  });
  return [
    ...CONTEXT_HEAD,
    "Each document's skeleton follows: one line per block, tagged [block <alias>], what the block says at a tenth of its length.",
    "",
    sections.join("\n\n"),
  ].join("\n");
}

/** The lines the select pass reads when the skeletons run past the budget:
    the routed parts' lines, then — when they still run past it — the lines
    ranked against the command, every document keeping at least its share
    of the top so no document goes unread. Returns the aliases shown. */
function cutLines(views: SkeletonView[], routed: Set<string> | null, command: string, budget: number): Set<string> {
  const candidates = views.flatMap((v) =>
    v.lines
      .filter((l) => !routed || (l.partAlias !== null && routed.has(l.partAlias)))
      .map((l) => ({ v, l })),
  );
  // A document whose parts the route pass left out still gets its top
  // lines below, from every line of it.
  const covered = new Set(candidates.map((c) => c.v.r.letter));
  for (const v of views) if (!covered.has(v.r.letter)) for (const l of v.lines) candidates.push({ v, l });
  const total = candidates.reduce((sum, c) => sum + lineCost(c.l), 0);
  if (total <= budget) return new Set(candidates.map((c) => c.l.alias));

  const ranked = rank(candidates, (c) => `${c.l.text} ${c.v.parts.find((p) => p.alias === c.l.partAlias)?.title ?? ""}`, command);
  const shown = new Set<string>();
  let used = 0;
  // Every document's top lines first, up to a share of the budget.
  const share = Math.floor(budget / (4 * Math.max(1, views.length)));
  const perDoc = new Map<string, number>();
  for (const { item } of ranked) {
    const letter = item.v.r.letter;
    const spent = perDoc.get(letter) ?? 0;
    const cost = lineCost(item.l);
    if (spent + cost > share) continue;
    perDoc.set(letter, spent + cost);
    shown.add(item.l.alias);
    used += cost;
  }
  // Then the rest of the budget, most relevant first.
  for (const { item } of ranked) {
    if (shown.has(item.l.alias)) continue;
    const cost = lineCost(item.l);
    if (used + cost > budget) continue;
    shown.add(item.l.alias);
    used += cost;
  }
  return shown;
}

/** The lines the select pass reads, split into calls: one call when they fit
    the skeleton budget (the lines as they are, byte-identical from turn to
    turn), else groups of about `group` chars in document order, a long
    document's lines over several groups. Each group: its documents and the
    aliases it shows. */
export function skeletonGroups(
  views: SkeletonView[],
  shown: Set<string> | null,
  budget: number,
  group: number,
): { views: SkeletonView[]; shown: Set<string> | null }[] {
  const lines = views.flatMap((v) => v.lines.filter((l) => !shown || shown.has(l.alias)).map((l) => ({ v, l })));
  const total = lines.reduce((sum, x) => sum + lineCost(x.l), 0);
  if (total <= budget) return [{ views, shown }];
  const groups: { views: SkeletonView[]; shown: Set<string> }[] = [];
  let open: { views: SkeletonView[]; shown: Set<string> } | null = null;
  let used = 0;
  for (const { v, l } of lines) {
    const cost = lineCost(l);
    if (!open || used + cost > group) {
      groups.push((open = { views: [], shown: new Set() }));
      used = 0;
    }
    if (open.views[open.views.length - 1] !== v) open.views.push(v);
    open.shown.add(l.alias);
    used += cost;
  }
  return groups;
}

const PICK_RX = /^([A-Z]+)(\d+)(?:\s*-\s*(?:([A-Z]+))?(\d+))?$/;

/** One pick of the select pass as aliases: an alias as it is (B12), or a
    range of consecutive blocks (B10-B15, B10-15) expanded in order. A pick
    that is not an alias is nothing. */
export function expandPick(pick: string): string[] {
  const m = PICK_RX.exec(pick.trim().toUpperCase());
  if (!m) return [];
  const [, letter, fromText, toLetter, toText] = m;
  if (toText === undefined) return [`${letter}${Number(fromText)}`];
  if (toLetter !== undefined && toLetter !== letter) return [];
  const from = Number(fromText);
  const to = Number(toText);
  if (to < from || to - from >= MAX_SELECTED) return [`${letter}${from}`];
  const out: string[] = [];
  for (let n = from; n <= to; n++) out.push(`${letter}${n}`);
  return out;
}

/** The documents' picks as one list, most relevant first across docs:
    every document's first pick, then every document's second, and so on, so
    the budget below is spent on every document alike rather than on the
    document listed first. */
export function interleave(lists: string[][]): string[] {
  const out: string[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const list of lists) if (i < list.length) out.push(list[i]);
  return out;
}

/** The select pass's pick cut to the budget: known aliases, once each, in
    the given order (most relevant first) until the chars run out. */
export function cutSelection(aliases: string[], blockByRef: Map<string, DocBlock>): Set<string> {
  const picked = new Set<string>();
  let used = 0;
  for (const alias of aliases) {
    const block = blockByRef.get(alias);
    if (!block || picked.has(block.alias)) continue;
    if (picked.size >= MAX_SELECTED) break;
    const cost = block.text.length + 40;
    if (used + cost > STITCH_SELECTED_BUDGET) continue;
    used += cost;
    picked.add(block.alias);
  }
  return picked;
}

// A document's opening, cut to its share of the budget: what the answer pass
// reads of a document the select pass picked nothing of.
function opening(r: Rendered, share: number): string[] {
  const picked: string[] = [];
  let used = 0;
  for (const block of r.blocks) {
    const cost = block.text.length + 40;
    if (used + cost > share) break;
    used += cost;
    picked.push(block.alias);
  }
  return picked;
}

// The words that ask for links, in the languages a command is most often
// typed in. A link is stored only when the model says the command asks for
// links AND the reader's own words name one: the model's reading alone is
// not enough to put links in the project. The list is wide on the verbs for
// linking and leaves out words a command to extract uses ("related to",
// "about the relation between").
const LINK_WORDS: RegExp[] = [
  /\b(?:inter|hyper)?link(?:s|ed|ing)?\b/i,
  /\bconnect(?:s|ed|ing|ion|ions)?\b/i,
  /\bcross[-\s]?referenc(?:e|es|ed|ing)\b/i,
  /\btie\b[^.?!\n]{0,60}\btogether\b/i,
  /链接|連結|连接|連接|关联|關聯|串联|串聯|连起来|連起來|联系起来|聯繫起來/,
  /\b(?:enlaza\w*|enlace\w*|vincul\w*|conect\w*)/i, // es, pt
  /\b(?:relie\w*|lien|liens|lier|connecte\w*)\b/i, // fr
  /\b(?:verkn(?:ü|ue)pf\w*|verbind\w*|verlink\w*)/i, // de
  /リンク|関連付け|結びつけ|つなげ|つなぐ/, // ja
  /링크|연결/, // ko
];

/** The text names a link: one of the words that ask for links is in it. */
export function namesLinks(text: string): boolean {
  return LINK_WORDS.some((rx) => rx.test(text));
}

// A command this short leans on the turn before it ("yes", "do it", "link
// them then"): the reader's last command and the reply to it are read too.
const FOLLOW_UP_CHARS = 40;

/** The reader's own words ask for links: the command names one, or the
    command is a short follow-up and the turn before it does. */
export function commandNamesLinks(command: string, history: StitchTurn[]): boolean {
  if (namesLinks(command)) return true;
  if (command.trim().length > FOLLOW_UP_CHARS) return false;
  // The last exchange: the reader's command before this one and its reply.
  const before = history.filter((turn) => turn.content.trim()).slice(-2);
  return before.some((turn) => namesLinks(turn.content));
}

// One tag of a reply: [block B12], and the forms a model also writes for
// blocks named together, [block B12, B14] and [block B10-B12].
const REPLY_TAG = /\[blocks? ([A-Za-z]+\d+(?:\s*(?:[,;]|-|–|and)\s*[A-Za-z]*\d+)*)\]/g;
// A range in a reply cites a few blocks, not a page of them.
const REPLY_RANGE_MAX = 12;
// Stands where a tag that names no block was, until its space is taken out.
const GONE = "\u0000";

/** The reply's block tags as the stored ids: the model writes [block B12],
    the reader's chips need [block <id>] (components/markdown.tsx). A tag
    that names several blocks becomes one tag per block, and a tag that
    names no block of the documents read is taken out: a chip never leads
    nowhere. cited: each stored block id in the reply with its document, so
    a chip in the Stitch box opens the document it cites. */
export function replyWithIds(
  reply: string,
  blockByRef: Map<string, DocBlock>,
): { reply: string; cited: Record<string, string> } {
  const cited: Record<string, string> = {};
  const text = reply.replace(REPLY_TAG, (tag, inner: string) => {
    // A stored id that happens to read like an alias stands as it is.
    if (blockByRef.get(inner)?.id === inner) return tag;
    const aliases = inner
      .split(/\s*(?:[,;]|and)\s*/i)
      .flatMap((pick) => expandPick(pick.replace(/–/g, "-")).slice(0, REPLY_RANGE_MAX));
    const tags: string[] = [];
    for (const alias of aliases) {
      const block = blockByRef.get(alias);
      if (!block || tags.includes(`[block ${block.id}]`)) continue;
      cited[block.id] = block.documentId;
      tags.push(`[block ${block.id}]`);
    }
    // A tag taken out takes the space before it along (GONE, below).
    return tags.length > 0 ? tags.join(" ") : GONE;
  });
  const out = text.replace(new RegExp(`[ \\t]*${GONE}`, "g"), "").trim();
  // A tag the model wrote with a stored id stands as it is, and is cited too.
  for (const m of out.matchAll(/\[block ([a-zA-Z0-9]+)\]/g)) {
    const block = blockByRef.get(m[1]);
    if (block) cited[block.id] = block.documentId;
  }
  return { reply: out, cited };
}

/** The documents as the reading passes and the answer pass see them: every
    document rendered under its letter, the ones with text to read, every
    block under its alias and its stored id, and the list the prompts name. */
export type Reading = {
  rendered: Rendered[];
  read: Rendered[];
  blockByRef: Map<string, DocBlock>;
  documentList: StitchDocumentCtx[];
};

/** The documents loaded by loadDocuments, ready for the reading passes.
    length: the chars of document text. */
export function readingOf(docs: Doc[]): Reading & { length: number } {
  const { rendered, length } = renderDocuments(docs);
  const read = rendered.filter((r) => r.coverage.status === "read");
  const blockByRef = new Map<string, DocBlock>();
  for (const r of rendered) {
    for (const b of r.blocks) {
      blockByRef.set(b.alias, b);
      blockByRef.set(b.id, b);
    }
  }
  const documentList = rendered.map((r) => ({
    tag: r.letter,
    title: r.doc.title,
    note: coverageNote(r.coverage),
    read: r.coverage.status === "read",
  }));
  return { rendered, read, blockByRef, documentList, length };
}

/** The reading passes (SPEC.md §22): the blocks a command needs, found from
    the documents' skeletons — the route pass past the skeleton budget, then
    the select pass — as aliases cut to the answer pass's budget. A pass that
    fails falls back (every line ranked, every document's opening), so the
    blocks always come back. Stitch reads them; so does the assistant at
    Project scope past the whole threshold (lib/assistant/project-reading.ts).
    feature: the usage record's name for the calls. */
export async function pickBlocks(input: {
  reading: Reading;
  command: string;
  history: ModelMessage[];
  profile: Awaited<ReturnType<typeof loadProfile>>;
  userId: string | null;
  feature: string;
  signal?: AbortSignal;
}): Promise<Set<string>> {
  const { rendered, read, blockByRef, documentList } = input.reading;
  const { profile, history } = input;
  const readRoute = await featureCall("stitch-select", STITCH_ROUTE_EFFORT);
  const readSelect = await featureCall("stitch-select", STITCH_SELECT_EFFORT);
  const readModel = readRoute.model;
  const readUsage = { userId: input.userId, feature: input.feature, model: readRoute.modelId };
  const aborted = () => {
    throw new Error("aborted");
  };

  // Every document's skeleton: stored, patched for small edits, or built
  // now. A build that fails reads the document's first words.
  const skeletons = await Promise.all(read.map((r) => ensureSkeleton(r.doc, input.userId, input.signal)));
  if (input.signal?.aborted) aborted();
  const views = read.map((r, i) => skeletonView(r, skeletons[i]));
  const skeletonLength = views.reduce((sum, v) => sum + v.lines.reduce((n, l) => n + lineCost(l), 0), 0);

  // Past the budget the select pass reads every line in groups (below);
  // past what the groups can read, the route pass names the parts first,
  // and the lines are cut to them and, if still too many, ranked against
  // the command. Jev reads part by part, so it routes past the budget.
  let shown: Set<string> | null = null;
  const jev = jevEnabled();
  const routeOver = jev ? STITCH_SKELETON_BUDGET : STITCH_GROUPED_MAX;
  if (skeletonLength > routeOver) {
    // Jev first (one noul per part), else the GLM route pass.
    let routed: Set<string> | null = jev ? await jevRouteParts(views, input.command, input.userId, input.signal) : null;
    if (input.signal?.aborted) aborted();
    if (!routed) {
      const route = await callForJson({
        model: readModel,
        messages: [
          { role: "system", content: routeSystem(views, rendered) },
          ...history,
          {
            role: "user",
            content: stitchRoutePrompt({ profile, documents: documentList, command: input.command, maxParts: MAX_ROUTED }),
          },
        ],
        maxOutputTokens: STITCH_SELECT_MAX_OUTPUT_TOKENS,
        providerOptions: readRoute.providerOptions,
        schema: routeSchema,
        label: "STITCH_ROUTE",
        usage: readUsage,
        abortSignal: input.signal,
      });
      if (!route.ok) {
        if (input.signal?.aborted) aborted();
        console.warn("[stitch] route pass failed, ranking every line:", route.error);
      } else {
        const partAliases = new Set(views.flatMap((v) => v.parts.map((p) => p.alias)));
        const picked = route.data.parts.map((p) => p.trim().toUpperCase()).filter((p) => partAliases.has(p));
        if (picked.length > 0) routed = new Set(picked);
      }
    }
    shown = cutLines(views, routed, input.command, routeOver);
  }

  // The picks by document, most relevant first within each: Jev's (one
  // noul per line), else the GLM select pass's, one call per group of
  // lines, the groups at once.
  let byDoc: Map<string, string[]> | null = jev
    ? await jevSelectLines(views, shown, input.command, input.userId, input.signal)
    : null;
  if (input.signal?.aborted) aborted();
  if (!byDoc) {
    const groups = skeletonGroups(views, shown, STITCH_SKELETON_BUDGET, STITCH_SKELETON_GROUP);
    const answers = await mapLimit(groups, STITCH_GROUP_CONCURRENCY, async (group) => {
      const letters = new Set(group.views.map((v) => v.r.letter));
      const pick = await callForJson({
        model: readModel,
        messages: [
          { role: "system", content: skeletonSystem(group.views, rendered.filter((r) => letters.has(r.letter)), group.shown) },
          ...history,
          {
            role: "user",
            content: stitchSelectPrompt({
              profile,
              documents: groups.length > 1 ? documentList.filter((d) => letters.has(d.tag)) : documentList,
              command: input.command,
              maxBlocks: MAX_SELECTED,
              partial: group.shown !== null,
            }),
          },
        ],
        maxOutputTokens: STITCH_SELECT_MAX_OUTPUT_TOKENS,
        providerOptions: readSelect.providerOptions,
        schema: selectSchema,
        label: "STITCH_SELECT",
        usage: readUsage,
        abortSignal: input.signal,
      });
      if (!pick.ok) {
        if (!input.signal?.aborted) console.warn("[stitch] select pass failed, reading the group's openings:", pick.error);
        return [];
      }
      return pick.data.blockIds.flatMap(expandPick);
    });
    if (input.signal?.aborted) aborted();
    byDoc = new Map<string, string[]>(read.map((r) => [r.doc.id, []]));
    for (const alias of answers.flat()) {
      const block = blockByRef.get(alias);
      if (block) byDoc.get(block.documentId)?.push(alias);
    }
  }
  const share = Math.floor(STITCH_SELECTED_BUDGET / read.length);
  // A document the pick names nothing of reads as its opening, so every
  // document read is under the answer pass.
  const picksByDoc = byDoc;
  const picks = read.map((r) => {
    const own = picksByDoc.get(r.doc.id) ?? [];
    return own.length > 0 ? own : opening(r, share);
  });
  if (input.signal?.aborted) aborted();
  return cutSelection(interleave(picks), blockByRef);
}

/** Run one Stitch command. Throws with the reason on a failed model call. */
export async function stitch(input: {
  notebookId: string;
  // The documents to read: the ones selected in the graph, or null for
  // every attached document.
  documentIds: string[] | null;
  userId: string | null;
  lang: Lang;
  command: string;
  history: StitchTurn[];
  // The generated document the reader has open and talks about (the Stitch
  // box on a page Stitch wrote): the route leaves it out of documentIds, so
  // a page is never its own source. A change the message asks for is the
  // page written again, as a new document: the page that is open stays as it
  // is, with its annotations and the notes that quote it.
  page?: { title: string; command: string; text: string };
  signal?: AbortSignal;
  // The run's stage as it starts (lib/derive/stages.ts): "select" (the
  // reading passes), "answer" (the answer pass), "save" (the links and the
  // page). The run opens on "read", the documents loading.
  onStage?: (stage: "select" | "answer" | "save") => void;
  onFailure: (reason: string) => Error;
}): Promise<StitchResult> {
  const docs = await loadDocuments(input.notebookId, input.documentIds);
  const { length, ...reading } = readingOf(docs);
  const { rendered, read, blockByRef, documentList } = reading;
  const coverage = rendered.map((r) => r.coverage);
  // Fewer than two documents read: no links can be drawn and no page can rest
  // on the docs, so nothing runs and nothing is stored. The result says
  // what was read of every document and why the rest were not.
  if (read.length < 2) return { reply: "", linkCount: 0, document: null, documents: coverage };

  const profile = await loadProfile(input.notebookId);
  const history: ModelMessage[] = input.history
    .slice(-MAX_HISTORY)
    .filter((turn) => turn.content.trim())
    .map((turn) => ({ role: turn.role, content: turn.content }));
  // The stitch feature's model answers (lib/feature-models.ts); the
  // stitch-select feature's model reads the skeletons in the route and
  // select passes, each at its own effort.
  const answer = await featureCall("stitch", STITCH_EFFORT);
  const model = answer.model;
  const usage = { userId: input.userId, feature: "stitch" as const, model: answer.modelId };

  // ── The reading passes: the blocks the command needs, from the skeletons ──
  let context = wholeSystem(rendered);
  let selected = false;
  if (length > STITCH_WHOLE_THRESHOLD) {
    input.onStage?.("select");
    const picked = await pickBlocks({
      reading,
      // A message about an open page reads what the page's own command
      // needs: "add the evidence" names no topic by itself.
      command: input.page?.command ? `${input.page.command}\n\n${input.command}` : input.command,
      history,
      profile,
      userId: input.userId,
      feature: "stitch",
      signal: input.signal,
    }).catch((err: unknown) => {
      throw input.signal?.aborted ? input.onFailure("aborted") : err;
    });
    context = selectedSystem(rendered, picked);
    selected = true;
  }

  // ── The links the project holds, for a command that names links ─────────
  // A command to remove links, or to add links without repeating one, needs
  // the links there are. They are listed only then, one short line a link
  // (linkLines), so a question pays nothing for them.
  const wordsAskLinks = commandNamesLinks(input.command, input.history);
  const held = wordsAskLinks ? await heldLinks(docs.map((d) => d.id)) : [];
  const linkByAlias = new Map(held.map((l, i) => [`L${i + 1}`, l]));
  // The annotations and the notes of the project on the documents read, for
  // the same command: a link may end on one (SPEC.md §13). Listed only when
  // the command names links, one short line each (noteLines).
  const letterOf = new Map(rendered.map((r) => [r.doc.id, r.letter]));
  const ends = wordsAskLinks
    ? (
        await projectLinkEnds(
          input.notebookId,
          read.map((r) => r.doc.id),
          Math.max(4, Math.floor(STITCH_NOTE_LIST_MAX / read.length)),
        )
      ).slice(0, STITCH_NOTE_LIST_MAX)
    : [];
  const endByAlias = new Map(ends.map((e, i) => [`N${i + 1}`, e]));

  // ── The answer pass ──────────────────────────────────────────────────────
  input.onStage?.("answer");
  const result = await callForJson({
    model,
    messages: [
      { role: "system", content: context },
      ...history,
      {
        role: "user",
        content: stitchPrompt({
          profile,
          lang: input.lang,
          documents: documentList,
          command: input.command,
          selected,
          page: input.page,
          links: linkLines(held, blockByRef, letterOf),
          notes: noteLines(ends, blockByRef, letterOf),
        }),
      },
    ],
    maxOutputTokens: STITCH_MAX_OUTPUT_TOKENS,
    providerOptions: answer.providerOptions,
    schema: outputSchema,
    label: "STITCH",
    usage,
    abortSignal: input.signal,
  });
  if (!result.ok) throw input.onFailure(result.error);
  input.onStage?.("save");

  // ── What the command asked for ───────────────────────────────────────────
  // Stitch always answers in its reply. A link is stored only when the model
  // says the command asks for links and the reader's own words name one; a
  // page only when the model says the command asks for one. Everything else
  // the model returned is left out: an answer never puts into the project
  // what the reader did not ask for.
  const { asked } = result.data;
  const proposed = asked.links && wordsAskLinks ? result.data.links : [];
  // The model read the command as asking for links, and the reader's words
  // name none: no link is made, and the reply says how to ask.
  const linksHeld = asked.links && !wordsAskLinks && result.data.links.length > 0;
  const page = asked.page ? result.data.document : null;

  // ── Links: block to block across docs, stored recommended ─────────────
  const existing = await db.docLink.findMany({
    where: { fromDocumentId: { in: docs.map((m) => m.id) } },
    select: { fromBlockId: true, quotedText: true, toDocumentId: true, toBlockId: true, fromNoteId: true, toNoteId: true },
  });
  const seen = new Set(
    existing.map((l) =>
      [
        l.fromBlockId,
        l.quotedText,
        l.toBlockId ?? l.toDocumentId,
        ...(l.fromNoteId || l.toNoteId ? [l.fromNoteId ?? "", l.toNoteId ?? ""] : []),
      ].join("|"),
    ),
  );
  let linkCount = 0;
  // A passage takes few links (STITCH_LINKS_PER_PASSAGE): the model lists
  // the strongest first, and the rest of a passage's links are left out.
  const perPassage = new Map<string, number>();
  const kept: LinkEnds[] = [];
  // A pair's links spread over the parts of each document
  // (STITCH_LINKS_PER_PART): a part of a document takes one link to one
  // other document, so a command's links never crowd into one part.
  const partOf = partsOfBlocks(rendered.map((r) => r.blocks));
  const perPart = new Map<string, number>();
  // An annotation or a note takes one link to one other document.
  const perNote = new Set<string>();
  for (const link of proposed) {
    if (linkCount >= MAX_LINKS) break;
    const fromNote = noteEndOf(endByAlias, link.fromNoteId);
    const toNote = noteEndOf(endByAlias, link.toNoteId);
    // An end that names an annotation or a note is that one: its quote is
    // its own anchor, never a quote the model wrote. A note alias that
    // names none drops the link.
    if ((link.fromNoteId && !fromNote) || (link.toNoteId && !toNote)) continue;
    const from = fromNote
      ? await noteAnchor(fromNote, blockByRef)
      : link.fromBlockId
        ? resolveQuote(blockByRef, link.fromBlockId, link.fromQuote)
        : null;
    const to = toNote
      ? await noteAnchor(toNote, blockByRef)
      : link.toBlockId
        ? resolveQuote(blockByRef, link.toBlockId, link.toQuote)
        : null;
    const fromDocumentId = fromNote?.documentId ?? from?.documentId;
    const toDocumentId = toNote?.documentId ?? to?.documentId;
    if (!fromDocumentId || !toDocumentId || fromDocumentId === toDocumentId) continue;
    // A link with no annotation and no note joins two passages.
    if ((!fromNote && !from) || (!toNote && !to)) continue;
    // The from end always carries an anchor (the row needs one): an
    // annotation or a note that quotes no words stands on the document's
    // first block with words, as a link drawn in the graph does (fromWhole).
    const fromWhole = !from;
    const first = fromWhole ? rendered.find((r) => r.doc.id === fromDocumentId)?.blocks[0] : undefined;
    const fromAnchor = from ?? (first ? resolvedAt(first, 0, first.text.length) : null);
    if (!fromAnchor) continue;
    // A link joins two passages by meaning. The same text twice is a copy,
    // not a link.
    if (from && to && sameText(from.quotedText, to.quotedText)) continue;
    const key = [
      fromAnchor.blockId,
      fromAnchor.quotedText,
      to?.blockId ?? toDocumentId,
      ...(fromNote || toNote ? [fromNote?.id ?? "", toNote?.id ?? ""] : []),
    ].join("|");
    if (seen.has(key)) continue;
    const noteKeys = [
      ...(fromNote ? [`${fromNote.id}|${toDocumentId}`] : []),
      ...(toNote ? [`${toNote.id}|${fromDocumentId}`] : []),
    ];
    if (noteKeys.some((k) => perNote.has(k))) continue;
    // Every link of a command makes a different point: a link whose two
    // passages overlap the two passages of a link kept before it is left out.
    if (from && to && kept.some((k) => overlappingLinks(k, { from, to }))) continue;
    // The passage and part limits count the passages the model chose: an
    // annotation's or a note's own anchor is the reader's choice.
    const passages = [...(from && !fromNote ? [from.blockId] : []), ...(to && !toNote ? [to.blockId] : [])];
    if (passages.some((id) => (perPassage.get(id) ?? 0) >= STITCH_LINKS_PER_PASSAGE)) continue;
    const partKeys = [
      ...(from && !fromNote ? [[partOf.get(from.blockId), toDocumentId]] : []),
      ...(to && !toNote ? [[partOf.get(to.blockId), fromDocumentId]] : []),
    ].flatMap(([part, other]) => (part ? [`${part}|${other}`] : []));
    if (partKeys.some((k) => (perPart.get(k) ?? 0) >= STITCH_LINKS_PER_PART)) continue;
    for (const k of partKeys) perPart.set(k, (perPart.get(k) ?? 0) + 1);
    for (const id of passages) perPassage.set(id, (perPassage.get(id) ?? 0) + 1);
    for (const k of noteKeys) perNote.add(k);
    seen.add(key);
    if (from && to) kept.push({ from, to });
    await db.docLink.create({
      data: {
        recommended: true,
        reason: link.reason.trim(),
        createdById: input.userId,
        fromDocumentId,
        fromBlockId: fromAnchor.blockId,
        startOffset: fromAnchor.startOffset,
        endOffset: fromAnchor.endOffset,
        quotedText: fromAnchor.quotedText,
        prefix: fromAnchor.prefix,
        suffix: fromAnchor.suffix,
        fromWhole,
        ...(fromNote ? { fromNoteId: fromNote.id } : {}),
        toDocumentId,
        ...(toNote ? { toNoteId: toNote.id } : {}),
        ...(to
          ? {
              toBlockId: to.blockId,
              toStartOffset: to.startOffset,
              toEndOffset: to.endOffset,
              toQuotedText: to.quotedText,
              toPrefix: to.prefix,
              toSuffix: to.suffix,
            }
          : {}),
      },
    });
    linkCount++;
  }

  // ── The generated document ───────────────────────────────────────────────
  let document: StitchResult["document"] = null;
  if (page) {
    document = await materializeGenerated({
      notebookId: input.notebookId,
      userId: input.userId,
      // A page written again keeps the command that made the first one, then
      // the message that asked for the change.
      command: input.page?.command ? `${input.page.command}\n\n${input.command}` : input.command,
      title: page.title.trim(),
      parts: page.parts.slice(0, MAX_PARTS),
      blockById: blockByRef,
    });
  }

  // ── Links to remove: proposed, never removed here ───────────────────────
  // The reader removes a link with Remove on its row in the reply (SPEC.md
  // §1: a delete runs only when the reader asked for that exact thing).
  // Held to the same two conditions as a link made: the model says the
  // command asks for it, and the reader's own words name a link.
  const titleOf = new Map(docs.map((d) => [d.id, d.title]));
  const removals: StitchRemoval[] = [];
  for (const removal of asked.remove && wordsAskLinks ? result.data.removeLinks : []) {
    const link = linkByAlias.get(removal.linkId.trim().replace(/^\[?link\s+/i, "").replace(/\]$/, "").toUpperCase());
    if (!link || removals.some((r) => r.id === link.id)) continue;
    removals.push({
      id: link.id,
      label: clip(link.reason?.trim() || link.title?.trim() || link.quotedText, 120),
      fromTitle: titleOf.get(link.fromDocumentId) ?? "",
      toTitle: titleOf.get(link.toDocumentId) ?? "",
      reason: removal.reason.trim(),
    });
  }

  if (linkCount > 0 || document) await bumpNotebook(input.notebookId);
  const { reply, cited } = replyWithIds(result.data.reply, blockByRef);
  return {
    // The held line is part of the reply, so a "yes" that follows it reads
    // it in the conversation and gets the links.
    reply: linksHeld ? [reply, translate(input.lang, "stitch.stitchLinksHeld")].filter(Boolean).join("\n\n") : reply,
    linkCount,
    document,
    documents: coverage,
    cited,
    ...(removals.length > 0 ? { removals } : {}),
  };
}

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

/** The links between the documents read, newest first, as the answer pass
    lists them: the reader's links and the recommended links. A link from a
    part of a generated document to the passage it came from is left out: a
    generated document's quote opens where it came from through that row
    (lib/links/stitch-link.ts), so the assistant never proposes to remove
    it. */
async function heldLinks(documentIds: string[]) {
  return db.docLink.findMany({
    where: {
      fromDocumentId: { in: documentIds },
      toDocumentId: { in: documentIds },
      fromDocument: { generatedCommand: null },
    },
    orderBy: { createdAt: "desc" },
    take: STITCH_LINK_LIST_MAX,
    select: {
      id: true,
      recommended: true,
      reason: true,
      title: true,
      quotedText: true,
      toQuotedText: true,
      fromWhole: true,
      fromDocumentId: true,
      fromBlockId: true,
      toDocumentId: true,
      toBlockId: true,
    },
  });
}

type HeldLink = Awaited<ReturnType<typeof heldLinks>>[number];

/** One line a link, under its alias (L1, L2): its two ends as block aliases,
    or the document's letter for a whole document, whether it is a
    recommended link, its description, and the first words of each passage. */
export function linkLines(links: HeldLink[], blockByRef: Map<string, DocBlock>, letterOf: Map<string, string>): string[] {
  return links.map((l, i) => {
    const from = l.fromWhole ? letterOf.get(l.fromDocumentId) : (blockByRef.get(l.fromBlockId)?.alias ?? letterOf.get(l.fromDocumentId));
    const to = (l.toBlockId && blockByRef.get(l.toBlockId)?.alias) || letterOf.get(l.toDocumentId);
    const said = l.reason?.trim() || l.title?.trim();
    const quotes = [l.fromWhole ? null : l.quotedText, l.toQuotedText]
      .filter((q): q is string => Boolean(q))
      .map((q) => `"${clip(q, STITCH_LINK_QUOTE_MAX)}"`);
    return `[link L${i + 1}] ${from} to ${to}${l.recommended ? " (recommended)" : ""}${said ? `: ${clip(said, 160)}` : ""}${quotes.length > 0 ? ` | ${quotes.join(" | ")}` : ""}`;
  });
}

/** One line an annotation or a note, under its alias (N1, N2): annotation
    or note, the block it is anchored to (or the document's letter when it
    quotes no words there), its own words, and the first words it quotes. */
export function noteLines(ends: LinkEndChoice[], blockByRef: Map<string, DocBlock>, letterOf: Map<string, string>): string[] {
  return ends.map((e, i) => {
    const block = e.blockId ? blockByRef.get(e.blockId)?.alias : undefined;
    const at = block ? `on ${block}` : `in ${letterOf.get(e.documentId) ?? "?"}`;
    const quote = e.quote ? ` | "${clip(e.quote, STITCH_LINK_QUOTE_MAX)}"` : "";
    return `[note N${i + 1}] ${e.kind === "note" ? "note" : "annotation"} ${at}: ${clip(e.text, STITCH_NOTE_TEXT_MAX)}${quote}`;
  });
}

/** The annotation or the note an alias names: N3, [note N3], note N3. */
function noteEndOf(endByAlias: Map<string, LinkEndChoice>, ref: string | null | undefined): LinkEndChoice | null {
  if (!ref) return null;
  const alias = ref.trim().replace(/^\[?note\s+/i, "").replace(/\]$/, "").toUpperCase();
  return endByAlias.get(alias) ?? null;
}

/** The anchor of an annotation or a note in its document (lib/links/
    note-end.ts), checked against the blocks read: the stored quote is the
    text at the stored offsets, or the end is the annotation or the note
    alone. */
async function noteAnchor(end: LinkEndChoice, blockByRef: Map<string, DocBlock>): Promise<Resolved | null> {
  const anchor = (await noteEnd(end.id, end.documentId))?.anchor;
  const block = anchor ? blockByRef.get(anchor.blockId) : undefined;
  if (!anchor || !block) return null;
  if (block.text.slice(anchor.startOffset, anchor.endOffset) !== anchor.quotedText) return null;
  return resolvedAt(block, anchor.startOffset, anchor.endOffset);
}

type Part = z.infer<typeof partSchema>;

// The generated document: parts become markdown, the markdown becomes blocks
// (lib/parse/markdown.ts), and every part links back to the document block it
// came from — a quote part to the passage it copied, a text part to each of
// its sources. Null when no part resolved: an empty page is not a document.
async function materializeGenerated(input: {
  notebookId: string;
  userId: string | null;
  command: string;
  title: string;
  parts: Part[];
  blockById: Map<string, DocBlock>;
}): Promise<StitchResult["document"]> {
  // One markdown chunk per part, and the sources each chunk carries. A quote
  // part's text is the resolved passage, never the model's copy of it.
  const chunks: { markdown: string; sources: Resolved[] }[] = [];
  const quoted = new Set<string>();
  for (const part of input.parts) {
    if (part.kind === "heading") {
      const text = part.text.trim().replace(/^#+\s*/, "");
      if (text) chunks.push({ markdown: `${part.level === 3 ? "###" : "##"} ${text}`, sources: [] });
    } else if (part.kind === "quote") {
      const resolved = resolveQuote(input.blockById, part.blockId, part.quote);
      if (!resolved || !resolved.quotedText.trim()) continue;
      // The same passage twice on one page is one passage.
      const key = `${resolved.blockId}|${resolved.startOffset}|${resolved.endOffset}`;
      if (quoted.has(key)) continue;
      quoted.add(key);
      chunks.push({ markdown: resolved.quotedText, sources: [resolved] });
    } else {
      const markdown = part.markdown.trim();
      if (!markdown) continue;
      // A part keeps its first sources (STITCH_SOURCES_PER_PART), one per
      // passage: every source is a Stitch link painted in two documents.
      const sources: Resolved[] = [];
      for (const s of part.sources) {
        if (sources.length >= STITCH_SOURCES_PER_PART) break;
        const resolved = resolveQuote(input.blockById, s.blockId, s.quote);
        if (!resolved) continue;
        const again = sources.some(
          (x) => x.blockId === resolved.blockId && x.startOffset < resolved.endOffset && resolved.startOffset < x.endOffset,
        );
        if (!again) sources.push(resolved);
      }
      chunks.push({ markdown, sources });
    }
  }
  if (!chunks.some((c) => c.sources.length > 0)) return null;

  // Each chunk parses on its own, so a chunk's blocks are known exactly; the
  // document is the chunks' blocks in order.
  const rows: (Pick<ParsedBlock, "type" | "text" | "html" | "citations" | "styles" | "links"> & {
    order: number;
    sources: Resolved[];
  })[] = [];
  for (const chunk of chunks) {
    const blocks = parseMarkdown(chunk.markdown);
    blocks.forEach((b, i) => {
      rows.push({
        order: rows.length,
        type: b.type,
        text: b.text,
        html: b.html,
        citations: b.citations,
        styles: b.styles,
        links: b.links,
        // The chunk's sources ride on its first block.
        sources: i === 0 ? chunk.sources : [],
      });
    });
  }
  if (rows.length === 0) return null;

  const created = await db.$transaction(async (tx) => {
    const doc = await tx.document.create({
      data: {
        title: input.title,
        parserVersion: PARSER_VERSION,
        generatedCommand: input.command.slice(0, 4_000),
      },
    });
    const blocks = await Promise.all(
      rows.map((row) =>
        tx.block.create({
          data: {
            documentId: doc.id,
            order: row.order,
            type: row.type,
            text: row.text,
            html: row.html,
            citations: row.citations,
            styles: row.styles,
            links: row.links,
          },
          select: { id: true, text: true },
        }),
      ),
    );
    // Provenance (SPEC.md §1): every part clicks back to the document block it
    // came from. The whole generated block is the anchor on this side.
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const block = blocks[i];
      if (!block.text.trim()) continue;
      for (const source of row.sources) {
        await tx.docLink.create({
          data: {
            recommended: false,
            reason: null,
            createdById: input.userId,
            fromDocumentId: doc.id,
            fromBlockId: block.id,
            startOffset: 0,
            endOffset: block.text.length,
            quotedText: block.text,
            prefix: "",
            suffix: "",
            toDocumentId: source.documentId,
            toBlockId: source.blockId,
            toStartOffset: source.startOffset,
            toEndOffset: source.endOffset,
            toQuotedText: source.quotedText,
            toPrefix: source.prefix,
            toSuffix: source.suffix,
          },
        });
      }
    }
    return doc;
  });
  // The page opens in the page editor (lib/docs/generated.ts). A failure
  // here leaves the rows; the first open makes the rich text.
  await giveGeneratedRichText(created.id, input.userId).catch(() => false);
  await attachDocument(input.notebookId, created.id);
  return { id: created.id, title: created.title };
}

/** Two quotes hold the same text: equal once case, punctuation, and spacing
    are set aside. */
export function sameText(a: string, b: string): boolean {
  const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const x = plain(a);
  return x !== "" && x === plain(b);
}

type PassageSpan = { blockId: string; startOffset: number; endOffset: number };
type LinkEnds = { from: PassageSpan; to: PassageSpan };

/** Two passages overlap: the same block, and more than half of the shorter
    passage lies inside the other. */
export function overlappingPassages(a: PassageSpan, b: PassageSpan): boolean {
  if (a.blockId !== b.blockId) return false;
  const shared = Math.min(a.endOffset, b.endOffset) - Math.max(a.startOffset, b.startOffset);
  const shorter = Math.min(a.endOffset - a.startOffset, b.endOffset - b.startOffset);
  return shorter > 0 && shared * 2 > shorter;
}

/** Two links overlap: each passage of one overlaps a passage of the other,
    in either direction. */
export function overlappingLinks(a: LinkEnds, b: LinkEnds): boolean {
  return (
    (overlappingPassages(a.from, b.from) && overlappingPassages(a.to, b.to)) ||
    (overlappingPassages(a.from, b.to) && overlappingPassages(a.to, b.from))
  );
}

/** The part each block sits in, for the spread of a command's links: the
    id of the last heading at or before the block, "start:<first block>"
    before the first heading. A document with fewer than two headings has no
    parts, and none of its blocks is in the map. */
export function partsOfBlocks(documents: { id: string; type: string }[][]): Map<string, string> {
  const partOf = new Map<string, string>();
  for (const blocks of documents) {
    if (blocks.filter((b) => b.type === "HEADING").length < 2) continue;
    let part = `start:${blocks[0].id}`;
    for (const block of blocks) {
      if (block.type === "HEADING") part = block.id;
      partOf.set(block.id, part);
    }
  }
  return partOf;
}
