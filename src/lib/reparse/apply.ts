import type { Prisma } from "@prisma/client";
import { resolveAnchor } from "@/lib/anchors/resolve";
import { mapBlocks, movedRows, placeAnchor, type MapRow, type ParseMap } from "@/lib/reparse/map";

// What a re-parse writes besides the rows (SPEC.md §5, Through a re-parse).
// A block document's re-parse replaces every row, so every anchor moves
// here, through the map, in the re-parse's own transaction: no annotation,
// note, or link waits for the next open to find its words. An import's
// anchors move in its save (lib/docs/sync.ts), which reads the same map;
// what is keyed to a whole row follows in followRows on both paths.
// Nothing here deletes a row: an anchor with no place stays as it is, and
// the reader's ladder (lib/anchors/resolve.ts) orphans it visibly.

const CONTEXT = 32; // prefix/suffix length (SPEC.md §5)

type Tx = Prisma.TransactionClient;

type Placed = { blockId: string; startOffset: number; endOffset: number; quotedText: string; prefix: string; suffix: string };

function placedIn(row: MapRow, start: number, end: number): Placed {
  return {
    blockId: row.id,
    startOffset: start,
    endOffset: end,
    quotedText: row.text.slice(start, end),
    prefix: row.text.slice(Math.max(0, start - CONTEXT), start),
    suffix: row.text.slice(end, end + CONTEXT),
  };
}

/** What is keyed to a whole row goes to the row that took its place: a
    jotting, and each account's reading position. Rows that kept their id
    need nothing. */
export async function followRows(tx: Tx, documentId: string, map: ParseMap): Promise<void> {
  const moved = movedRows(map);
  if (moved.size === 0) return;
  const [jotted, positions] = await Promise.all([
    tx.jotting.findMany({ where: { documentId }, select: { blockId: true }, distinct: ["blockId"] }),
    tx.readingPosition.findMany({ where: { documentId }, select: { blockId: true }, distinct: ["blockId"] }),
  ]);
  for (const { blockId } of jotted) {
    const to = moved.get(blockId);
    if (to) await tx.jotting.updateMany({ where: { documentId, blockId }, data: { blockId: to } });
  }
  for (const { blockId } of positions) {
    const to = moved.get(blockId);
    if (to) await tx.readingPosition.updateMany({ where: { documentId, blockId }, data: { blockId: to } });
  }
}

/** Move a block document's anchors from the rows a re-parse replaced to the
    rows it wrote: every text anchor of a note or an annotation, both ends
    of every link, the jottings, and the reading positions. `oldRows` were
    read before the rows went; `newRows` are the rows as stored. Returns how
    many anchors found their place and how many did not. */
export async function moveAnchors(
  tx: Tx,
  documentId: string,
  oldRows: MapRow[],
  newRows: MapRow[],
): Promise<{ moved: number; lost: number }> {
  const map = mapBlocks(oldRows, newRows);
  const newById = new Map(newRows.map((row) => [row.id, row]));
  const count = { moved: 0, lost: 0 };

  /** The map first; then the quote anywhere in the document, as the reader's
      ladder would find it on the next open. */
  const place = (anchor: { blockId: string; startOffset: number; endOffset: number; quote: string; prefix: string; suffix: string }): Placed | null => {
    const span = placeAnchor(map, anchor);
    const to = span ? newById.get(span.blockId) : undefined;
    if (span && to && span.end <= to.text.length) return placedIn(to, span.start, span.end);
    const found = anchor.quote
      ? resolveAnchor(newRows, {
          blockId: anchor.blockId,
          startOffset: anchor.startOffset,
          endOffset: anchor.endOffset,
          quotedText: anchor.quote,
          prefix: anchor.prefix,
          suffix: anchor.suffix,
        })
      : null;
    return found;
  };

  // A page anchor (a drawn region) and a video anchor skip the words: the
  // reader's ladder keeps them (lib/anchors/resolve.ts).
  const sources = await tx.source.findMany({
    where: { documentId, layer: null, startTime: null, orphaned: false },
    select: { id: true, blockId: true, startOffset: true, endOffset: true, quotedText: true, anchoredText: true, prefix: true, suffix: true, region: true },
  });
  for (const src of sources) {
    if (src.region !== null) continue;
    if (newById.has(src.blockId)) continue;
    const placed = place({ ...src, quote: src.anchoredText ?? src.quotedText });
    if (!placed) {
      count.lost++;
      continue;
    }
    count.moved++;
    await tx.source.update({
      where: { id: src.id },
      data: {
        blockId: placed.blockId,
        startOffset: placed.startOffset,
        endOffset: placed.endOffset,
        // The quote never changes (SPEC.md §5); the words the anchor covers
        // now ride anchoredText.
        anchoredText: placed.quotedText === src.quotedText ? null : placed.quotedText,
        prefix: placed.prefix,
        suffix: placed.suffix,
      },
    });
  }

  const links = await tx.docLink.findMany({
    where: { OR: [{ fromDocumentId: documentId }, { toDocumentId: documentId }] },
  });
  for (const link of links) {
    if (link.fromDocumentId === documentId && !link.fromOrphaned && !newById.has(link.fromBlockId)) {
      const placed = place({
        blockId: link.fromBlockId,
        startOffset: link.startOffset,
        endOffset: link.endOffset,
        quote: link.quotedText,
        prefix: link.prefix,
        suffix: link.suffix,
      });
      if (placed) {
        count.moved++;
        await tx.docLink.update({
          where: { id: link.id },
          data: {
            fromBlockId: placed.blockId,
            startOffset: placed.startOffset,
            endOffset: placed.endOffset,
            quotedText: placed.quotedText,
            prefix: placed.prefix,
            suffix: placed.suffix,
          },
        });
      } else count.lost++;
    }
    if (
      link.toDocumentId === documentId &&
      link.toBlockId &&
      !link.toOrphaned &&
      !newById.has(link.toBlockId) &&
      link.toStartOffset !== null &&
      link.toEndOffset !== null &&
      link.toQuotedText !== null
    ) {
      const placed = place({
        blockId: link.toBlockId,
        startOffset: link.toStartOffset,
        endOffset: link.toEndOffset,
        quote: link.toQuotedText,
        prefix: link.toPrefix ?? "",
        suffix: link.toSuffix ?? "",
      });
      if (placed) {
        count.moved++;
        await tx.docLink.update({
          where: { id: link.id },
          data: {
            toBlockId: placed.blockId,
            toStartOffset: placed.startOffset,
            toEndOffset: placed.endOffset,
            toQuotedText: placed.quotedText,
            toPrefix: placed.prefix,
            toSuffix: placed.suffix,
          },
        });
      } else count.lost++;
    }
  }

  await followRows(tx, documentId, map);
  return count;
}
