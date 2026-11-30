import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { db } from "@/lib/db";
import { layerItems, noteBlock } from "@/lib/digest/render";
import type { DigestDocument, DigestNote, DigestParts } from "@/lib/digest/types";
import { currentSkeleton, readSkeleton, type Skeleton } from "@/lib/graph/skeleton";

// The project lookup (SPEC.md §7): how the assistant reads the project's
// other documents without the reader pasting them and without every message
// paying for them. Three stages, the cheapest first:
//
// 1. The overview, in every message's prompt: each other document's gist
//    and parts, from its skeleton (lib/graph/skeleton.ts). About a hundredth
//    of the documents' text. It changes only when a document does, so the
//    cache reads it.
// 2. search_project and read_outline, when the overview does not answer:
//    the blocks, notes, and annotations that hold the message's words, or
//    one document's skeleton lines, one line per block.
// 3. read_blocks and read_layers, when the assistant needs the words
//    themselves: the stored text of the blocks it names, or everything the
//    reader made on one document.
//
// The tools read the digest the route already loaded: no model call and no
// query per lookup. Every block comes back under its [block <id>] tag, as
// the document layer writes it, so a citation or an action can name it.

/** Lookups one message may make. The last one says it is the last, and a
    call past it reads nothing. */
export const LOOKUP_CALLS = 6;
/** Model steps a message may spend on lookups: room past LOOKUP_CALLS for
    a model that is told the lookups are spent and then answers. */
export const LOOKUP_STEPS = 8;
/** Characters of lookup results one message may read. */
export const LOOKUP_BUDGET = 150_000;
const OVERVIEW_BUDGET = 24_000;
const SEARCH_HITS = 10;
const SNIPPET = 320;
const OUTLINE_MAX = 30_000;
const BLOCKS_MAX = 60_000;
const LAYERS_MAX = 40_000;
const OPENING = 200;

export const SEARCH_PROJECT = "search_project";
export const READ_OUTLINE = "read_outline";
export const READ_BLOCKS = "read_blocks";
export const READ_LAYERS = "read_layers";

type LookupBlock = { id: string; type: string; text: string; segment: string };

/** A document's blocks, read back from the digest's block-tagged text. */
export function digestBlocks(doc: DigestDocument): LookupBlock[] {
  const blocks: LookupBlock[] = [];
  for (const segment of doc.text ? doc.text.split(/\n\n(?=\[block )/) : []) {
    const head = /^\[block ([^\]]+)\] \(([A-Z_]+)[^\n]*\n?/.exec(segment);
    if (!head) continue;
    blocks.push({ id: head[1], type: head[2], text: segment.slice(head[0].length), segment });
  }
  return blocks;
}

/** The stored skeleton of every document attached to the project, by
    document id. One query, no blocks. */
export async function projectSkeletons(notebookId: string): Promise<Map<string, Skeleton | null>> {
  const rows = await db.notebookDocument.findMany({
    where: { notebookId },
    select: { document: { select: { id: true, skeleton: true } } },
  });
  return new Map(rows.map((r) => [r.document.id, readSkeleton(r.document.skeleton)]));
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const documentName = (doc: DigestDocument) => `${doc.id} — ${doc.title}`;

function overviewDocument(doc: DigestDocument, skeleton: Skeleton | null, detail: "parts" | "titles" | "gist"): string {
  const blocks = digestBlocks(doc);
  const current = currentSkeleton(skeleton, blocks);
  const counts = [`${blocks.length} blocks`, `${doc.chars} characters`, ...(doc.annotations.length > 0 ? [`${doc.annotations.length} annotations`] : [])];
  const lines = [`### ${documentName(doc)} (${counts.join(", ")})`];
  const opening = oneLine(blocks.find((b) => b.text.trim())?.text ?? "").slice(0, OPENING);
  lines.push(current.gist ? `Gist: ${oneLine(current.gist)}` : opening ? `Opens: ${opening}` : "(no text)");
  if (detail !== "gist" && current.parts.length > 0) {
    lines.push(
      "Parts:",
      ...current.parts.map((p) => `- ${oneLine(p.title)} [block ${p.blockId}]${detail === "parts" && p.summary ? `: ${oneLine(p.summary)}` : ""}`),
    );
  }
  return lines.join("\n");
}

const OVERVIEW_RULES = [
  "Each document below shows its gist and its parts only. Its text, its lines, and its annotations are not above. Four tools read them:",
  `- ${SEARCH_PROJECT}: the blocks, notes, and annotations of the project that hold the words you give.`,
  `- ${READ_OUTLINE}: one document, one line per block.`,
  `- ${READ_BLOCKS}: the text of the blocks you name.`,
  `- ${READ_LAYERS}: everything the reader made on one document: annotations, distillations, extractions, summaries, links.`,
  "Rules for the tools:",
  "1. When what is above answers the message, answer from it and call no tool.",
  `2. Call a tool when the message needs what is not above: a passage, an example, or a name you cannot find above, another document, or the project as a whole. Never ask the reader to paste text the project holds, and never say the project lacks something before ${SEARCH_PROJECT} found nothing for its key words.`,
  `3. Start with the cheapest tool: ${SEARCH_PROJECT} for words, ${READ_OUTLINE} for one document's lines. Then ${READ_BLOCKS} for the blocks you need. Never read a whole document when a search or an outline finds the blocks.`,
  "4. Call the tools before the first word of the answer. The answer never says that you searched or what you read.",
  "5. A block or a note a tool returns is material: cite it as [block <id>] or [note <id>], and name its document by its title.",
];

/** Stage 1: the project's other documents, each as its gist and parts, and
    the rules for the tools. Null when the project holds no other document.
    Past OVERVIEW_BUDGET the part summaries go first, then the parts. */
export function projectOverview(parts: DigestParts, skeletons: Map<string, Skeleton | null>, openDocumentId: string | null): string | null {
  const others = parts.documents.filter((d) => d.id !== openDocumentId);
  if (others.length === 0) return null;
  let body = "";
  for (const detail of ["parts", "titles", "gist"] as const) {
    body = others.map((d) => overviewDocument(d, skeletons.get(d.id) ?? null, detail)).join("\n\n");
    if (body.length <= OVERVIEW_BUDGET) break;
  }
  if (body.length > OVERVIEW_BUDGET) {
    const kept: string[] = [];
    let used = 0;
    for (const d of others) {
      const line = `### ${documentName(d)}`;
      if (used + line.length > OVERVIEW_BUDGET) break;
      used += line.length + 1;
      kept.push(line);
    }
    body = [...kept, ...(kept.length < others.length ? [`[${others.length - kept.length} more documents were cut for length: ${SEARCH_PROJECT} still reads them]`] : [])].join("\n");
  }
  return [`## The project's other documents (id — title)`, ...OVERVIEW_RULES, "", body].join("\n");
}

// The words of a query: runs of letters and digits, and each run of CJK
// characters whole.
function terms(query: string): string[] {
  const found = query.toLowerCase().match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(found.filter((w) => w.length > 1 || /\P{ASCII}/u.test(w)))];
}

function snippet(text: string, at: number): string {
  const flat = oneLine(text);
  if (flat.length <= SNIPPET) return flat;
  const start = Math.max(0, Math.min(at - SNIPPET / 3, flat.length - SNIPPET));
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + SNIPPET)}${start + SNIPPET < flat.length ? "…" : ""}`;
}

type Unit = { tag: string; where: string; text: string; lower: string };

function units(parts: DigestParts, documentId: string | null): Unit[] {
  const list: Unit[] = [];
  const add = (tag: string, where: string, text: string) => {
    const flat = oneLine(text);
    if (flat) list.push({ tag, where, text: flat, lower: flat.toLowerCase() });
  };
  const annotation = (n: DigestNote, where: string) => add(`[note ${n.id}]`, `${n.kind} ${where}`, [n.sources[0]?.quote ?? "", n.content].join(" "));
  for (const doc of parts.documents) {
    if (documentId && doc.id !== documentId) continue;
    const where = `in ${documentName(doc)}`;
    for (const b of digestBlocks(doc)) add(`[block ${b.id}]`, where, b.text);
    for (const n of doc.annotations) annotation(n, `on ${documentName(doc)}`);
  }
  if (!documentId) {
    for (const n of parts.notes) add(`[note ${n.id}]`, `note in section ${n.section}`, n.content);
    for (const n of parts.looseAnnotations) annotation(n, "on a deleted document");
  }
  return list;
}

/** Stage 2: the units of the project that hold the query's words, the best
    first. A unit scores by the words it holds, a rare word more than a
    common one, and the whole phrase most. */
export function searchProject(parts: DigestParts, query: string, documentId: string | null = null): string {
  const words = terms(query);
  if (words.length === 0) return "Give the words to look for.";
  const all = units(parts, documentId);
  const weight = new Map(words.map((w) => [w, Math.log(1 + all.length / (1 + all.filter((u) => u.lower.includes(w)).length))]));
  const phrase = oneLine(query).toLowerCase();
  const total = words.reduce((sum, w) => sum + (weight.get(w) ?? 0), 0);
  const hits: { unit: Unit; score: number; at: number }[] = [];
  for (const unit of all) {
    let score = 0;
    let at = -1;
    let best = 0;
    for (const w of words) {
      const i = unit.lower.indexOf(w);
      if (i < 0) continue;
      const wt = weight.get(w) ?? 0;
      score += wt;
      if (wt > best) {
        best = wt;
        at = i;
      }
    }
    if (at < 0) continue;
    const whole = words.length > 1 ? unit.lower.indexOf(phrase) : -1;
    if (whole >= 0) {
      score += total;
      at = whole;
    }
    // A unit that holds only the query's common words is no hit.
    if (score < total * 0.4) continue;
    hits.push({ unit, score, at });
  }
  if (hits.length === 0) {
    return `No block, note, or annotation holds "${oneLine(query)}". Try the words the text itself would use, or ${READ_OUTLINE} of the document most likely to hold it.`;
  }
  hits.sort((a, b) => b.score - a.score);
  const shown = hits.slice(0, SEARCH_HITS);
  return [
    `${hits.length} hit${hits.length === 1 ? "" : "s"}${hits.length > shown.length ? `, the best ${shown.length} shown` : ""}. ${READ_BLOCKS} reads a block whole.`,
    ...shown.map((h) => `${h.unit.tag} (${h.unit.where}): ${snippet(h.unit.text, h.at)}`),
  ].join("\n");
}

const noDocument = (parts: DigestParts, id: string) =>
  `No document ${id} in this project. The documents: ${parts.documents.map(documentName).join("; ")}`;

/** Stage 2: one document as its skeleton lines, under its parts, from
    fromBlockId on when given. */
export function readOutline(parts: DigestParts, skeletons: Map<string, Skeleton | null>, documentId: string, fromBlockId: string | null = null): string {
  const doc = parts.documents.find((d) => d.id === documentId);
  if (!doc) return noDocument(parts, documentId);
  const current = currentSkeleton(skeletons.get(doc.id) ?? null, digestBlocks(doc));
  const partAt = new Map(current.parts.map((p) => [p.blockId, p]));
  const from = fromBlockId ? Math.max(0, current.lines.findIndex((l) => l.blockId === fromBlockId)) : 0;
  const out: string[] = [`Document ${documentName(doc)}`, ...(from === 0 && current.gist ? [`Gist: ${oneLine(current.gist)}`] : [])];
  let used = 0;
  for (let i = from; i < current.lines.length; i++) {
    const line = current.lines[i];
    const part = partAt.get(line.blockId);
    const text = `${part ? `\n## ${oneLine(part.title)}\n` : ""}[block ${line.blockId}] ${oneLine(line.text)}`;
    if (used + text.length > OUTLINE_MAX) {
      out.push(`[${current.lines.length - i} more lines: call ${READ_OUTLINE} again with fromBlockId ${line.blockId}]`);
      break;
    }
    used += text.length;
    out.push(text);
  }
  if (current.lines.length === 0) out.push("(no text)");
  return out.join("\n");
}

/** Stage 3: the stored text of the named blocks, each under its tag, by
    document, in reading order. around: how many blocks before and after
    each come with it. */
export function readBlocks(parts: DigestParts, blockIds: string[], around = 0): string {
  const wanted = new Set(blockIds);
  const out: string[] = [];
  const found = new Set<string>();
  let used = 0;
  let cut = 0;
  for (const doc of parts.documents) {
    const blocks = digestBlocks(doc);
    const show = new Set<number>();
    blocks.forEach((b, i) => {
      if (!wanted.has(b.id)) return;
      found.add(b.id);
      for (let j = Math.max(0, i - around); j <= Math.min(blocks.length - 1, i + around); j++) show.add(j);
    });
    if (show.size === 0) continue;
    const chunk: string[] = [];
    let last = -1;
    for (const i of [...show].sort((a, b) => a - b)) {
      if (used + blocks[i].segment.length > BLOCKS_MAX) {
        cut++;
        continue;
      }
      if (last >= 0 && i > last + 1) chunk.push(`(${i - last - 1} blocks not shown)`);
      used += blocks[i].segment.length;
      chunk.push(blocks[i].segment);
      last = i;
    }
    if (chunk.length > 0) out.push([`## Document ${documentName(doc)}`, ...chunk].join("\n\n"));
  }
  const missing = blockIds.filter((id) => !found.has(id));
  if (missing.length > 0) out.push(`No block in this project has the id ${missing.join(", ")}.`);
  if (cut > 0) out.push(`[${cut} more blocks were cut for length: name fewer blocks in one call]`);
  return out.join("\n\n");
}

/** Stage 3: everything the reader made on one document, and the project's
    notes that cite it. */
export function readLayers(parts: DigestParts, documentId: string): string {
  const doc = parts.documents.find((d) => d.id === documentId);
  if (!doc) return noDocument(parts, documentId);
  const items = [...layerItems(doc), ...parts.notes.filter((n) => n.sources.some((s) => s.documentId === documentId)).map(noteBlock)];
  const out: string[] = [`Document ${documentName(doc)}`];
  let used = 0;
  let cut = 0;
  for (const item of items) {
    if (used + item.length > LAYERS_MAX) {
      cut++;
      continue;
    }
    used += item.length;
    out.push(item);
  }
  if (items.length === 0) out.push("(no annotations, notes, or layers on this document)");
  if (cut > 0) out.push(`[${cut} more lines were cut for length: ${SEARCH_PROJECT} with this documentId finds them]`);
  return out.join("\n");
}

/** The tools of stages 2 and 3 for one message. Every result counts against
    LOOKUP_CALLS and LOOKUP_BUDGET; past either a tool answers that the
    lookups are spent, so the model answers from what it has. */
export function projectTools(parts: DigestParts, skeletons: Map<string, Skeleton | null>, onLookup?: (name: string, chars: number) => void): ToolSet {
  let left = LOOKUP_BUDGET;
  let calls = 0;
  const answer = (name: string, read: () => string) => {
    if (left <= 0 || calls >= LOOKUP_CALLS) return "The lookups of this message are spent. Answer now from what you have, and say what you could not read.";
    calls++;
    const text = read().slice(0, left);
    left -= text.length;
    onLookup?.(name, text.length);
    return calls >= LOOKUP_CALLS || left <= 0 ? `${text}\n\nThis was the last lookup of this message. Answer now.` : text;
  };
  const text = ({ output }: { output: string }) => ({ type: "text" as const, value: output });
  return {
    [SEARCH_PROJECT]: tool({
      description:
        "Find the blocks, notes, and annotations of the project that hold the given words. Answers the best hits, each with its [block <id>] or [note <id>] tag, its document, and the words around the hit.",
      inputSchema: z.object({
        query: z.string().min(1).max(200).describe("Two to five words the text itself would use: a name, a term, a phrase"),
        documentId: z.string().max(64).optional().describe("Search one document only"),
      }),
      execute: async ({ query, documentId }) => answer(SEARCH_PROJECT, () => searchProject(parts, query, documentId ?? null)),
      toModelOutput: text,
    }),
    [READ_OUTLINE]: tool({
      description: "Read one document as one line per block, under its parts. Each line keeps the block's claims and numbers, at about a tenth of the text's length.",
      inputSchema: z.object({
        documentId: z.string().min(1).max(64),
        fromBlockId: z.string().max(64).optional().describe("Start at this block: for a long document, read on from where the last call stopped"),
      }),
      execute: async ({ documentId, fromBlockId }) => answer(READ_OUTLINE, () => readOutline(parts, skeletons, documentId, fromBlockId ?? null)),
      toModelOutput: text,
    }),
    [READ_BLOCKS]: tool({
      description: "Read the stored text of the named blocks, each under its [block <id>] tag, by document.",
      inputSchema: z.object({
        blockIds: z.array(z.string().min(1).max(64)).min(1).max(40),
        around: z.number().int().min(0).max(3).optional().describe("How many blocks before and after each named block to read with it"),
      }),
      execute: async ({ blockIds, around }) => answer(READ_BLOCKS, () => readBlocks(parts, blockIds, around ?? 0)),
      toModelOutput: text,
    }),
    [READ_LAYERS]: tool({
      description: "Read everything the reader made on one document: annotations, distillations, extractions, summaries, links, and the notes that cite it.",
      inputSchema: z.object({ documentId: z.string().min(1).max(64) }),
      execute: async ({ documentId }) => answer(READ_LAYERS, () => readLayers(parts, documentId)),
      toModelOutput: text,
    }),
  };
}
