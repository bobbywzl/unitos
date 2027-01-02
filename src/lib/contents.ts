import type { ModelMessage } from "ai";
import { z } from "zod";
import { bumpDocument } from "@/lib/collab";
import { db } from "@/lib/db";
import { CONTENTS_EFFORT, CONTENTS_MAX_OUTPUT_TOKENS } from "@/lib/derive/config";
import { featureCall, featureConfigured } from "@/lib/feature-models";
import { documentPrefix, pageNames } from "@/lib/derive/context";
import { callForJson } from "@/lib/derive/json-call";
import { contentsPrompt } from "@/lib/prompts/contents";
import type { UsageMeta } from "@/lib/usage";

// The contents of a document (SPEC.md §26): the parts a reader jumps
// between, each with the block it starts at. Built when the reader first
// opens Contents, never at ingest: one model call over the whole document,
// for a list many documents are never asked for. Stored on
// Document.contents as [{title, blockId, level}], in reading order. A
// re-parse replaces the blocks, so it clears the contents; the next open
// builds them again. When the model call fails, the document's headings
// stand in (headingContents): every HEADING block is a part, and nothing is
// stored, so the next open tries the model again.

const TITLE_MAX = 200;
const MAX_PARTS = 80;
const MIN_BLOCKS = 6; // under this a document has no parts

export type ContentsEntry = { title: string; blockId: string; level: 1 | 2 };

// A stored row. own: the reader's row, not one Generate contents wrote — a
// part the reader added, or a heading the reader removed. removed: the
// reader took the part at this block out of the list (the X on its row):
// no part and no heading lists there until the reader puts one back; the
// row keeps its title and whether AI wrote it, so Undo puts back what was
// there. A row without own is AI-written, also after the reader gave it a
// new title or removed it. Rows stored before the flags existed carry none
// and read as before.
export type ContentsRow = ContentsEntry & { own?: true; removed?: true };

const contentsSchema = z.object({
  parts: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(TITLE_MAX),
        blockId: z.string().min(1),
        level: z.number().int().min(1).max(2).default(1),
      }),
    )
    .max(MAX_PARTS * 2),
});

type ContentsBlock = { id: string; type: string; text: string; order: number; html?: string | null };

/** Every stored row, the removed ones too. A row without a title or block
    is skipped. */
export function contentsRows(value: unknown): ContentsRow[] {
  if (!Array.isArray(value)) return [];
  const rows: ContentsRow[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    if (typeof row.title !== "string" || typeof row.blockId !== "string") continue;
    rows.push({
      title: row.title,
      blockId: row.blockId,
      level: row.level === 2 ? 2 : 1,
      ...(row.own === true ? { own: true as const } : {}),
      ...(row.removed === true ? { removed: true as const } : {}),
    });
  }
  return rows;
}

/** The stored contents as entries: the parts, never a removed row. */
export function contentsEntries(value: unknown): ContentsEntry[] {
  return contentsRows(value)
    .filter((row) => !row.removed)
    .map(({ title, blockId, level }) => ({ title, blockId, level }));
}

/** Generate contents has written the stored parts: a row that is not the
    reader's own, removed or not. Once it has, the headings no longer stand
    in, whatever the reader removes. */
export function contentsGenerated(value: unknown): boolean {
  return contentsRows(value).some((row) => !row.own);
}

/** What the list shows (SPEC.md §26). With AI-written parts stored: the
    stored parts. Without: the document's headings, less the removed ones,
    with the reader's own parts among them. Always in reading order.
    removed: the blocks the reader took out of the list, which the page
    editor's panel hides its headings by. */
export function contentsList(
  contents: unknown,
  blocks: (ContentsBlock & { html: string | null })[],
  title?: string,
): { parts: ContentsEntry[]; fallback: boolean; removed: string[] } {
  const rows = contentsRows(contents);
  const removed = rows.filter((row) => row.removed).map((row) => row.blockId);
  const kept = rows.filter((row) => !row.removed);
  const fallback = !contentsGenerated(contents);
  const gone = new Set(removed);
  const own = new Set(kept.map((row) => row.blockId));
  const listed: ContentsEntry[] = fallback
    ? [...headingContents(blocks, title).filter((h) => !gone.has(h.blockId) && !own.has(h.blockId)), ...kept]
    : kept;
  const orderOf = new Map(blocks.map((b) => [b.id, b.order]));
  const at = (entry: ContentsEntry) => orderOf.get(entry.blockId) ?? Number.MAX_SAFE_INTEGER;
  const parts = listed
    .map((entry, i) => ({ entry, i }))
    .sort((a, b) => at(a.entry) - at(b.entry) || a.i - b.i)
    .map(({ entry }) => ({ title: entry.title, blockId: entry.blockId, level: entry.level }));
  return { parts, fallback, removed };
}

/** The first words of a block, as the title of a part the reader adds
    there without writing one. */
export function partTitleFrom(text: string): string {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const head = words.slice(0, 8).join(" ");
  const cut = head.length > 60 ? `${head.slice(0, 60).trimEnd()}…` : head;
  return words.length > 8 && !cut.endsWith("…") ? `${cut}…` : cut;
}

/** The reader's edit of the list (SPEC.md §26), as the rows to store.
    remove: no part lists at the block. set: the reader's part at the
    block, with this title; it takes the place of any row there. */
export function editContents(
  contents: unknown,
  edit: { remove: string } | { set: ContentsEntry },
): ContentsRow[] {
  const blockId = "remove" in edit ? edit.remove : edit.set.blockId;
  const rows = contentsRows(contents);
  const at = rows.find((row) => row.blockId === blockId);
  const rest = rows.filter((row) => row.blockId !== blockId);
  // A block with no row is a heading that stood in, or a new part: the
  // reader's own. A row keeps whether AI wrote it.
  const own = at ? at.own : (true as const);
  const flags = own ? { own } : {};
  if ("remove" in edit) return [...rest, { title: at?.title ?? "", blockId, level: at?.level ?? 1, ...flags, removed: true }];
  return [...rest, { title: edit.set.title.trim().slice(0, TITLE_MAX), blockId, level: edit.set.level, ...flags }];
}

/** A heading block's level from its html (h1 → 1); null when the html
    does not say. */
function headingDepth(block: { html?: string | null }): number | null {
  const depth = /<h([1-6])/i.exec(block.html ?? "")?.[1];
  return depth ? Number(depth) : null;
}

/** The title block: the first heading when it repeats the document's title
    (an import's Title stands under its kicker, a PDF's under its permission
    line), or the first block when it is a heading above every other heading
    of the document (one h1 over h2 parts). A first heading at the level of
    the others is the first part, not a title: "Part 1" over "Part 2" to
    "Part 10" is listed with them. */
function titleBlockId(
  blocks: { id: string; type: string; text: string; html?: string | null }[],
  title?: string,
): string | undefined {
  const key = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const headings = blocks.filter((b) => b.type === "HEADING");
  const heading = headings[0];
  if (heading && title !== undefined && key(heading.text) === key(title)) return heading.id;
  if (blocks[0]?.type !== "HEADING") return undefined;
  const top = headingDepth(blocks[0]);
  const rest = headings.slice(1).map(headingDepth);
  // No other heading: the first block is the title.
  if (rest.length === 0) return blocks[0].id;
  if (top === null || rest.some((d) => d === null || d <= top)) return undefined;
  return blocks[0].id;
}

// The blocks a part can start at: content, never the title block, a page
// marker, or the video block.
function startable(block: ContentsBlock, titleId: string | undefined): boolean {
  if (block.type === "PAGE" || block.type === "VIDEO") return false;
  if (block.id === titleId) return false;
  return block.text.trim().length > 0;
}

/** The model's parts against the stored blocks: an id that names no block
    drops, a part that starts before the previous one drops (reading order
    is the rule), and two parts at one block are one. A level 2 part with
    no level 1 part before it is level 1. */
function resolveParts(
  parts: { title: string; blockId: string; level: number }[],
  blocks: ContentsBlock[],
  title: string,
): ContentsEntry[] {
  const orderOf = new Map(blocks.map((b) => [b.id, b.order]));
  const titleId = titleBlockId(blocks, title);
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const out: ContentsEntry[] = [];
  let last = -1;
  let hasTop = false;
  for (const part of parts) {
    const block = byId.get(part.blockId);
    const order = orderOf.get(part.blockId);
    if (!block || order === undefined || order <= last || !startable(block, titleId)) continue;
    const level: 1 | 2 = part.level === 2 && hasTop ? 2 : 1;
    if (level === 1) hasTop = true;
    out.push({ title: part.title.trim(), blockId: part.blockId, level });
    last = order;
    if (out.length >= MAX_PARTS) break;
  }
  return out;
}

/** The document's headings as its contents: what stands in when the model
    call fails, and the contents of a document with no model. Level from
    the heading's level in the html (h1, h2 → 1; deeper → 2). Nothing when
    the document has no headings past its title. */
export function headingContents(
  blocks: (ContentsBlock & { html: string | null })[],
  title?: string,
): ContentsEntry[] {
  const titleId = titleBlockId(blocks, title);
  const out: ContentsEntry[] = [];
  let hasTop = false;
  for (const block of blocks) {
    if (block.type !== "HEADING" || !startable(block, titleId)) continue;
    const depth = Number(/<h([1-6])/i.exec(block.html ?? "")?.[1] ?? 2);
    const level: 1 | 2 = depth >= 3 && hasTop ? 2 : 1;
    if (level === 1) hasTop = true;
    out.push({ title: block.text.trim().slice(0, TITLE_MAX), blockId: block.id, level });
    if (out.length >= MAX_PARTS) break;
  }
  return out;
}

/** Build the contents: one model call over the whole document, stored on
    the document. Returns the entries; [] when the document is too short to
    have parts. Throws with the reason on a failed model call. signal: the
    reader's Stop (SPEC.md §26) ends the model call, and nothing is stored. */
export async function buildContents(
  documentId: string,
  userId: string | null,
  signal?: AbortSignal,
): Promise<ContentsEntry[]> {
  if (!(await featureConfigured("contents"))) return [];
  const document = await db.document.findUnique({
    where: { id: documentId },
    include: {
      blocks: {
        orderBy: { order: "asc" },
        select: { id: true, type: true, text: true, order: true, html: true, startTime: true, endTime: true, cell: true, page: true },
      },
    },
  });
  if (!document) return [];
  const readable = document.blocks.filter((b) => b.type !== "PAGE" && b.text.trim().length > 0);
  if (readable.length < MIN_BLOCKS) return [];

  const messages: ModelMessage[] = [
    { role: "system", content: documentPrefix(document.title, document.blocks, document.references, pageNames(document)) },
    { role: "user", content: contentsPrompt({ blockCount: readable.length, maxParts: MAX_PARTS }) },
  ];
  const contentsCall = await featureCall("contents", CONTENTS_EFFORT);
  const result = await callForJson({
    model: contentsCall.model,
    messages,
    maxOutputTokens: CONTENTS_MAX_OUTPUT_TOKENS,
    providerOptions: contentsCall.providerOptions,
    schema: contentsSchema,
    label: "CONTENTS",
    usage: { userId, feature: "contents", model: contentsCall.modelId } satisfies UsageMeta,
    abortSignal: signal,
  });
  if (!result.ok) throw new Error(result.error);
  if (signal?.aborted) throw new Error("The reader stopped the contents.");

  // The reader's own parts and the parts the reader removed stand: read
  // again now, since the call took a while. An AI-written part never
  // lands on a block that holds either.
  const now = await db.document.findUnique({ where: { id: documentId }, select: { contents: true } });
  const readers = contentsRows(now?.contents).filter((row) => row.own);
  const taken = new Set(readers.map((row) => row.blockId));
  const written = resolveParts(result.data.parts, document.blocks, document.title).filter((p) => !taken.has(p.blockId));
  const rows: ContentsRow[] = [...written, ...readers];
  await db.document.update({ where: { id: documentId }, data: { contents: rows } });
  await bumpDocument(documentId);
  return contentsList(rows, document.blocks, document.title).parts;
}

/** A block's text as the carry compares it: one space between words, no case. */
function carryKey(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/** The stored contents carried onto a re-parse's new blocks (SPEC.md §26):
    the blocks are new, so the parts' block ids are stale, but the parts
    themselves are the reader's, written once and asked for. Each part finds
    the new block whose text is its old block's — the whole text, else its
    first 60 characters — in reading order past the part before it; a part
    whose text is gone drops, and a level 2 part left without a level 1 part
    before it is level 1. When fewer than half of the parts carry, the
    document changed too much for the list to stand: nothing carries, and
    the next Generate contents writes them anew. */
export function carryContents(
  contents: unknown,
  oldBlocks: { id: string; text: string }[],
  newBlocks: { id: string; text: string }[],
): ContentsRow[] {
  // In reading order of the old blocks: the reader's own parts and the
  // removed rows are stored after the AI-written parts.
  const oldAt = new Map(oldBlocks.map((b, i) => [b.id, i]));
  const stored = contentsRows(contents)
    .map((row, i) => ({ row, i }))
    .sort((a, b) => (oldAt.get(a.row.blockId) ?? 0) - (oldAt.get(b.row.blockId) ?? 0) || a.i - b.i)
    .map(({ row }) => row);
  if (stored.length === 0) return [];
  const oldText = new Map(oldBlocks.map((b) => [b.id, carryKey(b.text)]));
  const keys = newBlocks.map((b) => carryKey(b.text));
  const out: ContentsRow[] = [];
  let from = 0;
  let hasTop = false;
  for (const part of stored) {
    const text = oldText.get(part.blockId);
    if (!text) continue;
    let index = keys.findIndex((key, i) => i >= from && key === text);
    if (index === -1) {
      const head = text.slice(0, 60);
      index = keys.findIndex((key, i) => i >= from && key.startsWith(head));
    }
    if (index === -1) continue;
    const level: 1 | 2 = part.level === 2 && hasTop ? 2 : 1;
    if (level === 1 && !part.removed) hasTop = true;
    out.push({ ...part, blockId: newBlocks[index].id, level });
    from = index + 1;
  }
  // What the reader did to the list is the reader's: it carries whenever
  // its text is found, also when the AI-written parts do not.
  const written = (rows: ContentsRow[]) => rows.filter((row) => !row.own).length;
  return written(out) * 2 >= written(stored) ? out : out.filter((row) => row.own);
}
