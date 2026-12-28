import type { ModelMessage } from "ai";
import { z } from "zod";
import { hasMedia } from "@/lib/parse/figure-audit";
import { callForJson } from "@/lib/derive/json-call";
import type { UsageMeta } from "@/lib/usage";
import type { LinkSpan, ParsedBlock, StyleSpan } from "@/lib/parse/types";
import { DEFAULT_PARSE_MODEL, parseCall, parseConfigured, type ParseModel } from "@/lib/parse/model";

// AI structure pass: after the mechanical parse, the model tidies the block
// list — drop residual junk, fix a wrong type, merge a split fragment. It
// references blocks by index only and never writes text, so it cannot invent
// content. On any failure the mechanical blocks stand (SPEC.md §2 quality bar).
// A URL document gets this work from the layout pass (lib/parse/layout.ts),
// which reads the page's HTML as well; this pass alone runs for a PDF with
// upload instructions, and for a URL whose page html is not at hand.
const MAX_LISTED_BLOCKS = 500;

const RETYPABLE = new Set(["PARAGRAPH", "HEADING", "LIST", "CODE"]);

const structureSchema = z.object({
  ops: z
    .array(
      z.object({
        index: z.number().int().min(0),
        action: z.enum(["drop", "retype", "merge_up"]),
        type: z.enum(["PARAGRAPH", "HEADING", "LIST", "CODE"]).optional(),
      }),
    )
    .max(600),
});

const coreSchema = z.object({
  ranges: z
    .array(z.object({ start: z.number().int().min(0), end: z.number().int().min(0) }))
    .max(50),
});

function clip(s: string, n = 160): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

function structurePrompt(title: string | null, blocks: ParsedBlock[]): string {
  const listing = blocks.map((b, i) => `[${i}] ${b.type}: ${clip(b.text)}`).join("\n");
  return [
    `A document${title ? ` titled "${title}"` : ""} was parsed into the numbered blocks below.`,
    "Return ops that clean the structure. Ops reference blocks by index. Never rewrite text.",
    "1. drop: the block is not article content — site chrome, cookie or newsletter fragments,",
    "   share or subscribe fragments, unhydrated widget values (a bare \"0\" or \"0.0M\" and the",
    "   labels around them), stray link lists, footer text.",
    "2. retype: the block has the wrong type. Allowed between PARAGRAPH, HEADING, LIST, CODE",
    "   only. Include \"type\".",
    "3. merge_up: the block is a fragment split mid-sentence from the block above it. Both",
    "   must be PARAGRAPH.",
    "Also drop a leading heading that merely repeats the document title.",
    "Keep every block that is article content. When unsure, keep.",
    "A contents list of this article (entries that point at its own headings), the kicker, the",
    "byline, the date, and the metadata line are article content: keep them.",
    'Return ONLY JSON: {"ops": [{"index": 0, "action": "drop"}, {"index": 4, "action": "retype", "type": "HEADING"}]}',
    "An empty ops array is a valid answer.",
    "",
    "Blocks:",
    listing,
  ].join("\n");
}

function corePrompt(title: string | null, blocks: ParsedBlock[]): string {
  const listing = blocks.map((b, i) => `[${i}] ${b.type}: ${clip(b.text)}`).join("\n");
  return [
    `A web page${title ? ` titled "${title}"` : ""} was parsed into the numbered blocks below.`,
    "Separate the core article from everything else on the page.",
    "Return ranges of block indexes that are the core article — the content a reader",
    "opened this page for: title, byline, abstract, headings, paragraphs, figures,",
    "tables, equations, code, footnotes, references.",
    "Every block outside the ranges is dropped: site navigation, header and footer",
    "link lists, newsletter signup, cookie banners, social links, related-article",
    "promos, comment sections, legal boilerplate.",
    "Ranges are inclusive. Use several ranges when promos interrupt the article.",
    "When unsure about a block, keep it inside a range.",
    "A contents list of this article (entries that point at its own headings), the kicker, the",
    "byline, the date, and the metadata line are article content: keep them.",
    'Return ONLY JSON: {"ranges": [{"start": 2, "end": 41}]}',
    "",
    "Blocks:",
    listing,
  ].join("\n");
}

// Core pass: the model marks which block ranges are the article; everything else
// on the page is dropped. Runs before the structure pass, so the structure pass
// only tidies real content. References blocks by index only — it cannot invent
// content. On any failure, or a selection that keeps almost nothing, the full
// block list stands.
export async function selectCoreBlocks(
  blocks: ParsedBlock[],
  title: string | null,
  // The pass's time budget (lib/parse/ingest.ts modelPassSignal): past it the
  // call aborts and the blocks stand.
  signal?: AbortSignal,
  // The model to run on: the parse model unless a caller picks another
  // (scripts/parse-compare.ts).
  choice: ParseModel = DEFAULT_PARSE_MODEL,
): Promise<ParsedBlock[]> {
  return (await selectCore(blocks, title, signal, choice)) ?? blocks;
}

/** The core pass, with a failed model call told apart: null when the call
    did not answer (an error, the time budget, an abort), so a caller with a
    second call (lib/parse/hedge.ts) waits for it. */
export async function selectCore(
  blocks: ParsedBlock[],
  title: string | null,
  signal?: AbortSignal,
  choice: ParseModel = DEFAULT_PARSE_MODEL,
): Promise<ParsedBlock[] | null> {
  if (!(await parseConfigured(choice)) || blocks.length < 5) return blocks;
  const listed = blocks.slice(0, MAX_LISTED_BLOCKS);

  const messages: ModelMessage[] = [{ role: "user", content: corePrompt(title, listed) }];
  const { model, providerOptions, modelId } = await parseCall(choice);
  const result = await callForJson({
    model,
    messages,
    maxOutputTokens: 16384,
    providerOptions,
    schema: coreSchema,
    label: "INGEST_CORE",
    usage: { userId: null, feature: "parse", model: modelId } satisfies UsageMeta,
    abortSignal: signal,
  });
  if (!result.ok) {
    console.warn(`[ingest] core pass failed, keeping all blocks: ${result.error}`);
    return null;
  }

  const keep = new Set<number>();
  for (const range of result.data.ranges) {
    const end = Math.min(listed.length - 1, range.end);
    for (let i = Math.max(0, range.start); i <= end; i++) keep.add(i);
  }
  // Blocks past the listing cap were never judged; keep them.
  for (let i = listed.length; i < blocks.length; i++) keep.add(i);
  // A figure inside the article's span is the article's, whatever the ranges
  // say: a chart between two kept paragraphs is never chrome. Figures before
  // the first kept block and after the last still go — logos, share icons.
  const keptIndexes = [...keep];
  if (keptIndexes.length > 0) {
    const first = Math.min(...keptIndexes);
    const last = Math.max(...keptIndexes);
    for (let i = first; i <= last; i++) if (hasMedia(blocks[i])) keep.add(i);
  }

  const kept = blocks.filter((_, i) => keep.has(i));
  const keptChars = kept.reduce((n, b) => n + b.text.length, 0);
  // Underreach guard: a selection that keeps almost nothing is wrong.
  if (kept.length < 3 || keptChars < 400) {
    console.warn(`[ingest] core pass kept ${kept.length} blocks / ${keptChars} chars, ignored`);
    return blocks;
  }
  console.log(`[ingest] core: kept ${kept.length}/${blocks.length} blocks`);
  return kept;
}

// The layout tokens a retyped block keeps: alignment holds for any text
// block; a role (kicker, caption, display) belonged to the old type.
function retypedHtml(block: ParsedBlock, type: ParsedBlock["type"]): string | undefined {
  const tokens = (/^<[a-z][a-z0-9]*\b[^>]*\bclass="([^"]*)"/i.exec(block.html ?? "")?.[1] ?? "")
    .split(/\s+/)
    .filter((t) => t === "center" || t === "right");
  const attr = tokens.length > 0 ? ` class="${tokens.join(" ")}"` : "";
  if (type === "HEADING") return `<h2${attr}>`;
  if (type === "PARAGRAPH" && attr) return `<p${attr}>`;
  return undefined;
}

function coversWhole(text: string, span: { start: number; end: number }): boolean {
  return text.slice(0, span.start).trim() === "" && text.slice(span.end).trim() === "";
}

function shifted<T extends { start: number; end: number }>(spans: T[] | undefined, by: number): T[] {
  return (spans ?? []).map((s) => ({ ...s, start: s.start + by, end: s.end + by }));
}

export async function structureBlocks(
  blocks: ParsedBlock[],
  title: string | null,
  signal?: AbortSignal,
  choice: ParseModel = DEFAULT_PARSE_MODEL,
): Promise<ParsedBlock[]> {
  if (!(await parseConfigured(choice)) || blocks.length < 5) return blocks;
  const listed = blocks.slice(0, MAX_LISTED_BLOCKS);

  const messages: ModelMessage[] = [{ role: "user", content: structurePrompt(title, listed) }];
  const { model, providerOptions, modelId } = await parseCall(choice);
  const result = await callForJson({
    model,
    messages,
    maxOutputTokens: 24576,
    providerOptions,
    schema: structureSchema,
    label: "INGEST_STRUCTURE",
    usage: { userId: null, feature: "parse", model: modelId } satisfies UsageMeta,
    abortSignal: signal,
  });
  if (!result.ok) {
    console.warn(`[ingest] structure pass failed, keeping mechanical blocks: ${result.error}`);
    return blocks;
  }

  const drops = new Set<number>();
  const retypes = new Map<number, ParsedBlock["type"]>();
  const merges = new Set<number>();
  for (const op of result.data.ops) {
    if (op.index >= listed.length) continue;
    // A figure with media is never dropped: the rule is the code's, not the
    // model's, so the parse keeps its figures under any model.
    if (op.action === "drop") {
      if (!hasMedia(blocks[op.index])) drops.add(op.index);
    } else if (op.action === "retype" && op.type && RETYPABLE.has(blocks[op.index].type)) {
      retypes.set(op.index, op.type);
    } else if (op.action === "merge_up") merges.add(op.index);
  }
  // Overreach guard: a pass that wants to drop much of the document is wrong.
  const dropCeiling = 0.4;
  if (drops.size > blocks.length * dropCeiling) {
    console.warn(`[ingest] structure pass wanted ${drops.size}/${blocks.length} drops, ignored`);
    return blocks;
  }

  const out: ParsedBlock[] = [];
  blocks.forEach((block, i) => {
    if (drops.has(i)) return;
    let next = block;
    const retype = retypes.get(i);
    if (retype && retype !== block.type) {
      // Spans, the fragment, and the alignment travel; the html's role
      // tokens belonged to the old type. A span over a whole heading is
      // redundant: headings are set bold already.
      const html = retypedHtml(block, retype);
      const styles =
        retype === "HEADING" ? block.styles?.filter((s) => !coversWhole(block.text, s)) : block.styles;
      next = {
        type: retype,
        text: block.text,
        ...(html !== undefined ? { html } : {}),
        ...(block.citations ? { citations: block.citations } : {}),
        ...(styles && styles.length > 0 ? { styles } : {}),
        ...(block.links ? { links: block.links } : {}),
        ...(block.fragment !== undefined ? { fragment: block.fragment } : {}),
      };
    }
    const previous = out[out.length - 1];
    if (merges.has(i) && previous?.type === "PARAGRAPH" && next.type === "PARAGRAPH") {
      // Both texts are normalized, so the join is one space: citation,
      // style, and link offsets in the merged-up block shift by
      // previous.text.length + 1.
      const shift = previous.text.length + 1;
      const citations = [...(previous.citations ?? []), ...shifted(next.citations, shift)];
      const styles: StyleSpan[] = [...(previous.styles ?? []), ...shifted(next.styles, shift)];
      const links: LinkSpan[] = [...(previous.links ?? []), ...shifted(next.links, shift)];
      out[out.length - 1] = {
        ...previous,
        text: `${previous.text} ${next.text}`.replace(/\s+/g, " ").trim(),
        ...(citations.length > 0 ? { citations } : {}),
        ...(styles.length > 0 ? { styles } : {}),
        ...(links.length > 0 ? { links } : {}),
      };
      return;
    }
    out.push(next);
  });
  if (out.length === 0) return blocks;
  console.log(
    `[ingest] structure: ${drops.size} dropped, ${retypes.size} retyped, ${merges.size} merged`,
  );
  return out;
}
