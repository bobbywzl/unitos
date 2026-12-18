import { db } from "@/lib/db";
import { trivialEdits } from "@/lib/history/trivial";
import { NOTE_MERGE_KIND } from "@/lib/notes/merge-snapshot";
import { partOf, removedSubject } from "@/lib/history/subject";
import type { EditItem, HistoryEntry, HistoryPart } from "@/lib/types";

// The History panel's rows (SPEC.md §12): the project's events (deletions,
// detachments, merges) merged with every attached document's edits, newest
// first. One page is HISTORY_PAGE rows; Show older reads the page under the
// last row shown, so every row, a removed note kept whole among them, is
// reachable. History's This document reads one document's rows
// (`documentId`): its edits, the notes and annotations removed that quoted
// it or were made on it, and its removal from the project. Read-only:
// nothing here writes a row.

export const HISTORY_PAGE = 100;

/** Where a page ends: the last row shown. Rows older than it come next. */
export type HistoryCursor = { at: Date; id: string };

/** Rows strictly older than the cursor, by (createdAt, id) descending. */
function olderThan(cursor: HistoryCursor | null) {
  return cursor
    ? {
        OR: [
          { createdAt: { lt: cursor.at } },
          { createdAt: cursor.at, id: { lt: cursor.id } },
        ],
      }
    : {};
}

/** The ids of the project's events about one document: a removed note made
    on it or quoting it, and its removal from the project. */
async function eventsOfDocument(notebookId: string, documentId: string): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "NotebookEvent"
    WHERE "notebookId" = ${notebookId} AND (
      ("kind" = 'DOCUMENT_DETACH' AND "meta" ->> 'documentId' = ${documentId})
      OR ("kind" = 'NOTE_REMOVE' AND (
        "meta" -> 'kept' ->> 'documentId' = ${documentId}
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof("meta" -> 'kept' -> 'sources') = 'array' THEN "meta" -> 'kept' -> 'sources' ELSE '[]'::jsonb END
          ) AS s
          WHERE s ->> 'documentId' = ${documentId}
        )
      ))
    )`;
  return rows.map((r) => r.id);
}

const newestFirst = (a: HistoryEntry, b: HistoryEntry) =>
  b.createdAt.localeCompare(a.createdAt) || (b.id < a.id ? -1 : b.id > a.id ? 1 : 0);

export async function historyPage(
  notebookId: string,
  attachedIds: string[],
  cursor: HistoryCursor | null = null,
  limit = HISTORY_PAGE,
  { documentId }: { documentId?: string } = {},
): Promise<{ entries: HistoryEntry[]; more: boolean }> {
  // This document: the project's events that name it. A removed note names
  // it by its own document or by a quote's; a detach by its documentId.
  const eventIds = documentId === undefined ? null : await eventsOfDocument(notebookId, documentId);
  // The newest `limit` rows of the union are among the newest `limit` of
  // each table; one more of each says whether older rows remain.
  const [events, edits] = await Promise.all([
    // meta is left out: a detach keeps the project's work on the document
    // there (lib/documents/detach.ts), and the panel reads none of it.
    eventIds !== null && eventIds.length === 0
      ? []
      : db.notebookEvent.findMany({
          where: { notebookId, ...(eventIds ? { id: { in: eventIds } } : {}), ...olderThan(cursor) },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          select: { id: true, userId: true, kind: true, content: true, createdAt: true },
        }),
    attachedIds.length > 0
      ? db.blockEdit.findMany({
          where: { documentId: { in: attachedIds }, ...olderThan(cursor) },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          include: {
            document: { select: { title: true } },
            // The discussion under each edit (reply-thread.tsx), oldest first.
            replies: { orderBy: { createdAt: "asc" } },
          },
        })
      : [],
  ]);
  // Small edits are marked (lib/history/trivial.ts) so the panel folds them.
  const trivial = await trivialEdits(edits);
  // A removed note or section kept whole can be restored (lib/notes/removed.ts): read
  // as two flags, never the kept note itself. A removed document's row
  // reads its document's id, so the row can offer Add back.
  // A merge keeps the notes it took (lib/notes/merge-snapshot.ts): its
  // row restores them, and reads as restored once its Undo or a Restore
  // put them back.
  const flagged = events
    .filter(
      (e) =>
        e.kind === "NOTE_REMOVE" ||
        e.kind === "SECTION_REMOVE" ||
        e.kind === "DOCUMENT_DETACH" ||
        e.kind === NOTE_MERGE_KIND,
    )
    .map((e) => e.id);
  // What a removed note was (lib/history/subject.ts) is read from the kept
  // note by field, never the kept note itself: its section, the tool that
  // wrote it, its color, and its first quote with the quote's document.
  const flags =
    flagged.length === 0
      ? []
      : await db.$queryRaw<
          {
            id: string;
            kept: boolean;
            restored: boolean;
            documentId: string | null;
            sectionTitle: string | null;
            sectionId: string | null;
            derivationType: string | null;
            color: string | null;
            sourceCount: number;
            quote: string | null;
            quoteDocumentId: string | null;
            noteDocumentId: string | null;
            noteCount: number | null;
          }[]
        >`
          SELECT "id",
                 (CASE WHEN "kind" = ${NOTE_MERGE_KIND}
                       THEN jsonb_typeof("meta" -> 'notes') = 'array' AND jsonb_array_length("meta" -> 'notes') > 0
                       ELSE ("meta" -> 'kept') IS NOT NULL END) IS TRUE AS "kept",
                 (("meta" -> 'restoredAt') IS NOT NULL OR ("kind" = ${NOTE_MERGE_KIND} AND ("meta" -> 'undoneAt') IS NOT NULL)) AS "restored",
                 ("meta" ->> 'documentId') AS "documentId",
                 ("meta" ->> 'sectionTitle') AS "sectionTitle",
                 ("meta" -> 'kept' ->> 'sectionId') AS "sectionId",
                 ("meta" -> 'kept' ->> 'derivationType') AS "derivationType",
                 ("meta" -> 'kept' ->> 'color') AS "color",
                 (CASE WHEN jsonb_typeof("meta" -> 'kept' -> 'sources') = 'array'
                       THEN jsonb_array_length("meta" -> 'kept' -> 'sources') ELSE 0 END)::int AS "sourceCount",
                 LEFT("meta" -> 'kept' -> 'sources' -> 0 ->> 'quotedText', 300) AS "quote",
                 ("meta" -> 'kept' -> 'sources' -> 0 ->> 'documentId') AS "quoteDocumentId",
                 ("meta" -> 'kept' ->> 'documentId') AS "noteDocumentId",
                 (CASE WHEN "kind" = ${NOTE_MERGE_KIND} AND jsonb_typeof("meta" -> 'notes') = 'array'
                       THEN jsonb_array_length("meta" -> 'notes') + 1
                       WHEN "kind" = 'SECTION_REMOVE' AND jsonb_typeof("meta" -> 'noteCount') = 'number'
                       THEN ("meta" ->> 'noteCount')::int END)::int AS "noteCount"
          FROM "NotebookEvent" WHERE "id" = ANY(${flagged})`;
  const flagsOf = new Map(flags.map((r) => [r.id, r]));
  // Add back shows while the document is out of the project and still exists.
  const detachedIds = [
    ...new Set(
      flags
        .map((r) => r.documentId)
        .filter((id): id is string => !!id && !attachedIds.includes(id)),
    ),
  ];
  const stillThere =
    detachedIds.length === 0
      ? new Set<string>()
      : new Set(
          (await db.document.findMany({ where: { id: { in: detachedIds } }, select: { id: true } })).map((d) => d.id),
        );
  const addBackOf = (id: string): string | null => {
    const documentId = flagsOf.get(id)?.documentId;
    return documentId && stillThere.has(documentId) ? documentId : null;
  };
  // A removed note's section, to tell a note from an annotation, and the
  // title of the document its quote is in.
  const sectionIds = [...new Set(flags.map((r) => r.sectionId).filter((id): id is string => !!id))];
  const hiddenOf = new Map(
    sectionIds.length === 0
      ? []
      : (await db.section.findMany({ where: { id: { in: sectionIds } }, select: { id: true, hidden: true } })).map(
          (r) => [r.id, r.hidden] as const,
        ),
  );
  const placeOf = (id: string): string | null => {
    const r = flagsOf.get(id);
    return r?.quoteDocumentId ?? r?.noteDocumentId ?? null;
  };
  const placeIds = [...new Set(events.map((e) => (e.kind === "NOTE_REMOVE" ? placeOf(e.id) : null)).filter((id): id is string => !!id))];
  const titleOf = new Map(
    placeIds.length === 0
      ? []
      : (await db.document.findMany({ where: { id: { in: placeIds } }, select: { id: true, title: true } })).map(
          (d) => [d.id, d.title] as const,
        ),
  );
  const removedNote = (id: string): Partial<HistoryEntry> => {
    const r = flagsOf.get(id);
    if (!r) return { subject: "note" };
    const place = placeOf(id);
    return {
      subject: removedSubject({
        sectionTitle: r.sectionTitle,
        sectionHidden: r.sectionId ? (hiddenOf.get(r.sectionId) ?? null) : null,
        kept: r.kept,
        derivationType: r.derivationType,
        color: r.color,
        sourceCount: r.sourceCount,
      }),
      ...(r.quote ? { quote: r.quote } : {}),
      ...(r.color ? { color: r.color } : {}),
      ...(place && titleOf.has(place) ? { documentTitle: titleOf.get(place)! } : {}),
    };
  };
  // What each edit is on: its block's type while the block is there, else
  // the type its removal kept.
  const blockIds = [...new Set(edits.map((e) => e.blockId).filter((id): id is string => !!id))];
  const liveBlocks =
    blockIds.length === 0
      ? []
      : await db.block.findMany({ where: { id: { in: blockIds } }, select: { id: true, type: true, cell: true } });
  const partByBlock = new Map<string, HistoryPart>(liveBlocks.map((b) => [b.id, partOf(b.type, b.cell !== null)]));
  const goneIds = blockIds.filter((id) => !partByBlock.has(id));
  if (goneIds.length > 0) {
    const removals = await db.blockEdit.findMany({
      where: { blockId: { in: goneIds }, kind: "BLOCK_REMOVE" },
      select: { blockId: true, meta: true },
    });
    for (const r of removals) {
      const type = (r.meta as { type?: unknown } | null)?.type;
      if (r.blockId && typeof type === "string") partByBlock.set(r.blockId, partOf(type));
    }
  }
  const partOfEdit = (e: (typeof edits)[number]): HistoryPart => {
    const type = (e.meta as { type?: unknown } | null)?.type;
    const part = typeof type === "string" && e.kind === "BLOCK_REMOVE" ? partOf(type) : ((e.blockId && partByBlock.get(e.blockId)) || "paragraph");
    // A paragraph with no words, added or removed: a blank line.
    if (part === "paragraph" && (e.kind === "BLOCK_ADD" || e.kind === "BLOCK_REMOVE") && !(e.after ?? e.before ?? "").trim()) {
      return "blankLine";
    }
    return part;
  };
  const all: HistoryEntry[] = [
    ...events.map(
      (e): HistoryEntry => ({
        id: e.id,
        userId: e.userId,
        kind: e.kind as HistoryEntry["kind"],
        content: e.content,
        documentTitle: null,
        ...(e.kind === "NOTE_REMOVE" ? removedNote(e.id) : {}),
        ...((e.kind === "SECTION_REMOVE" || e.kind === NOTE_MERGE_KIND) && typeof flagsOf.get(e.id)?.noteCount === "number"
          ? { noteCount: flagsOf.get(e.id)!.noteCount! }
          : {}),
        ...((e.kind === "NOTE_REMOVE" || e.kind === "SECTION_REMOVE" || e.kind === NOTE_MERGE_KIND) &&
        flagsOf.get(e.id)?.kept
          ? { restorable: true, restored: flagsOf.get(e.id)!.restored }
          : {}),
        ...(e.kind === "DOCUMENT_DETACH" && addBackOf(e.id) ? { addBackDocumentId: addBackOf(e.id)! } : {}),
        createdAt: e.createdAt.toISOString(),
      }),
    ),
    ...edits.map(
      (e): HistoryEntry => ({
        id: e.id,
        userId: e.userId,
        kind: e.kind as HistoryEntry["kind"],
        content:
          e.kind === "TEXT_EDIT" || e.kind === "BLOCK_ADD"
            ? (e.after ?? e.before ?? "")
            : e.kind === "BLOCK_REMOVE"
              ? (e.before ?? "")
              : ((e.meta as { quotedText?: string; to?: string } | null)?.quotedText ??
                (e.meta as { to?: string } | null)?.to ??
                ""),
        documentTitle: e.document.title,
        documentId: e.documentId,
        blockId: e.blockId,
        part: partOfEdit(e),
        edit: {
          before: e.before,
          after: e.after,
          meta: e.meta as EditItem["meta"],
          replies: e.replies.map((r) => ({
            id: r.id,
            content: r.content,
            userId: r.userId,
            resolvedById: r.resolvedById,
            createdAt: r.createdAt.toISOString(),
          })),
        },
        createdAt: e.createdAt.toISOString(),
        // A blank line added or removed is a small edit too.
        trivial: (trivial.get(e.id) ?? false) || partOfEdit(e) === "blankLine",
      }),
    ),
  ].sort(newestFirst);
  return { entries: all.slice(0, limit), more: all.length > limit };
}
