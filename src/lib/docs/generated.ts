import type { BlockType } from "@prisma/client";
import { db } from "@/lib/db";
import { deriveBlocks, ensureBlockIds, hasBlockIds } from "@/lib/docs/blocks";
import { richTextFromImport } from "@/lib/docs/import";
import { sanitizeRichText, type RichNode } from "@/lib/docs/schema";
import { syncRichText } from "@/lib/docs/sync";
import { carriedIds, IMPORT_MAX_JSON_BYTES, IMPORT_MAX_ROWS } from "@/lib/parse/ingest";
import type { ParsedBlock } from "@/lib/parse/types";

// ── A generated document opens in the page editor (SPEC.md §29) ─────────────
// A generated document is written as Block rows (lib/graph/stitch.ts
// materializeGenerated, lib/assistant/document.ts). Its rich text is made
// from those rows once: at the write, or on the first open of a generated
// document made before this. Every row whose words stand as they were keeps
// its id, so its links and anchors stay exact; an anchor on a row that
// splits (a list's lines, a table's cells) moves by its quote. The document
// stays a generated document (Document.generatedCommand) and is no import
// (Document.importRev stays null): no import line, no re-parse.

type StoredBlock = {
  id: string;
  type: BlockType;
  text: string;
  html: string | null;
  citations: unknown;
  styles: unknown;
  links: unknown;
};

const spans = <T,>(value: unknown): T[] | undefined => (Array.isArray(value) && value.length > 0 ? (value as T[]) : undefined);

const parsedBlock = (block: StoredBlock): ParsedBlock => ({
  type: block.type,
  text: block.text,
  ...(block.html ? { html: block.html } : {}),
  citations: spans(block.citations),
  styles: spans(block.styles),
  links: spans(block.links),
});

function withIds(doc: RichNode, ids: Map<string, string>): RichNode {
  const walk = (node: RichNode): RichNode => {
    const id = node.attrs?.blockId;
    const carried = typeof id === "string" ? ids.get(id) : undefined;
    const out: RichNode = carried ? { ...node, attrs: { ...node.attrs, blockId: carried } } : { ...node };
    if (node.content) out.content = node.content.map(walk);
    return out;
  };
  return walk(doc);
}

/** The rich text for a generated document's rows, each unchanged row under
    its own id. Null when the rows are past the page editor's size guard. */
export function richTextFromGenerated(blocks: StoredBlock[]): RichNode | null {
  const out = richTextFromImport({ kind: "markdown", title: null, titleFromOriginal: false, blocks: blocks.map(parsedBlock) });
  if (out.size.rows > IMPORT_MAX_ROWS || out.size.json > IMPORT_MAX_JSON_BYTES) return null;
  const clean = sanitizeRichText(out.richText);
  if (!clean) return null;
  const richText = hasBlockIds(clean) ? clean : ensureBlockIds(clean);
  return withIds(richText, carriedIds(blocks, deriveBlocks(richText)));
}

/** Give a generated document its rich text, once. False when the document
    is not a generated document, already has rich text, or is past the size
    guard: it stays as it is. */
export async function giveGeneratedRichText(documentId: string, userId: string | null): Promise<boolean> {
  const document = await db.document.findUnique({
    where: { id: documentId },
    select: {
      generatedCommand: true,
      richTextRev: true,
      blocks: {
        orderBy: { order: "asc" },
        select: { id: true, type: true, text: true, html: true, citations: true, styles: true, links: true },
      },
    },
  });
  if (!document || document.generatedCommand === null || document.blocks.length === 0) return false;
  const richText = richTextFromGenerated(document.blocks);
  if (!richText) return false;
  return db.$transaction(
    async (tx) => {
      // Two opens at once: the second finds the rich text and writes nothing.
      const [row] = await tx.$queryRaw<{ rich: boolean }[]>`
        SELECT ("richText" IS NOT NULL) AS rich FROM "Document" WHERE "id" = ${documentId} FOR UPDATE`;
      if (!row || row.rich) return false;
      const synced = await syncRichText({ tx, documentId, userId, baseRev: document.richTextRev, richText, bulk: true });
      if (!synced.ok) return false;
      // A bulk save marks an import; a generated document is not one.
      await tx.document.update({ where: { id: documentId }, data: { importRev: null } });
      return true;
    },
    { timeout: 120_000, maxWait: 15_000 },
  );
}
