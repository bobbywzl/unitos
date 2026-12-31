import { db } from "@/lib/db";
import type { AwayChange } from "@/lib/types";
import type { AwayWindow } from "@/lib/visit";

// The change bars' rows (SPEC.md §12): what collaborators changed in one
// document while the account was away, one row per block that is still
// there. Read-only: nothing here writes a row.

/** The edits that leave a block to mark; a removal leaves none. */
const MARKED = ["TEXT_EDIT", "BLOCK_ADD", "BLOCK_MOVE", "FORMAT", "STYLE", "LINE_JOIN", "LINE_SPLIT", "SPEAKER"];
const AWAY_EDITS = 2000;

export async function awayChanges(documentId: string, myId: string, away: AwayWindow | null): Promise<AwayChange[]> {
  if (!away) return [];
  const edits = await db.blockEdit.findMany({
    where: {
      documentId,
      kind: { in: MARKED },
      blockId: { not: null },
      userId: { not: null },
      NOT: { userId: myId },
      createdAt: { gt: away.from, lte: away.to },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: AWAY_EDITS,
    select: { blockId: true, userId: true, kind: true, before: true },
  });
  const byBlock = new Map<string, AwayChange>();
  for (const e of edits) {
    if (!e.blockId || !e.userId) continue;
    const had = byBlock.get(e.blockId);
    if (!had) {
      // A text edit marks the lines it changed; any other edit, the block.
      byBlock.set(e.blockId, {
        blockId: e.blockId,
        userId: e.userId,
        before: e.kind === "TEXT_EDIT" ? e.before : null,
      });
    } else {
      // The last person to change the block signs its bar.
      had.userId = e.userId;
      if (e.kind !== "TEXT_EDIT") had.before = null;
    }
  }
  return [...byBlock.values()];
}

/** The links collaborators made, accepted, proposed, or edited while the
    account was away, for the graph's marks (SPEC.md §13): the link's id and
    the last collaborator to change it. A removed link leaves no mark. */
export async function awayLinks(documentIds: string[], myId: string, away: AwayWindow | null): Promise<Record<string, string>> {
  if (!away || documentIds.length === 0) return {};
  const [made, edits] = await Promise.all([
    db.docLink.findMany({
      where: {
        fromDocumentId: { in: documentIds },
        toDocumentId: { in: documentIds },
        createdById: { not: null },
        NOT: { createdById: myId },
        createdAt: { gt: away.from, lte: away.to },
      },
      take: AWAY_EDITS,
      select: { id: true, createdById: true },
    }),
    db.blockEdit.findMany({
      where: {
        documentId: { in: documentIds },
        kind: { in: ["LINK_ADD", "LINK_EDIT"] },
        userId: { not: null },
        NOT: { userId: myId },
        createdAt: { gt: away.from, lte: away.to },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: AWAY_EDITS,
      select: { userId: true, meta: true },
    }),
  ]);
  const byLink: Record<string, string> = {};
  for (const l of made) if (l.createdById) byLink[l.id] = l.createdById;
  for (const e of edits) {
    const linkId = (e.meta as { linkId?: unknown } | null)?.linkId;
    if (typeof linkId === "string" && e.userId) byLink[linkId] = e.userId;
  }
  return byLink;
}
