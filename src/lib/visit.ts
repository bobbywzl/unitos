import { db } from "@/lib/db";

// An account's visits to a project (SPEC.md §12, NotebookVisit). The page's
// render and the sync poll stamp the visit. A stamp more than AWAY_GAP_MS
// after the last one starts a new visit: the time between is the time away.
// The change bars mark what collaborators edited in it.

/** No stamp for this long: the account was away. */
export const AWAY_GAP_MS = 10 * 60_000;
/** A visit under way writes its stamp this often at the most. */
const STAMP_EVERY_MS = 30_000;

/** The time away before the visit under way: its two ends. */
export type AwayWindow = { from: Date; to: Date };

/** Stamps the visit and answers the time away before it; null on a first
    visit. A preview build reads the production database before its
    migration runs: with no table, nothing is stamped. */
export async function stampVisit(notebookId: string, userId: string): Promise<AwayWindow | null> {
  try {
    const now = new Date();
    const row = await db.notebookVisit.findUnique({ where: { notebookId_userId: { notebookId, userId } } });
    if (!row) {
      await db.notebookVisit.upsert({
        where: { notebookId_userId: { notebookId, userId } },
        update: {},
        create: { notebookId, userId, seenAt: now, visitAt: now },
      });
      return null;
    }
    const gap = now.getTime() - row.seenAt.getTime();
    if (gap > AWAY_GAP_MS) {
      await db.notebookVisit.update({
        where: { id: row.id },
        data: { seenAt: now, visitAt: now, awayFrom: row.seenAt },
      });
      return { from: row.seenAt, to: now };
    }
    if (gap > STAMP_EVERY_MS) await db.notebookVisit.update({ where: { id: row.id }, data: { seenAt: now } });
    return row.awayFrom ? { from: row.awayFrom, to: row.visitAt } : null;
  } catch {
    return null;
  }
}
