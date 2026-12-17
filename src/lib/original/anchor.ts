import { db } from "@/lib/db";
import { pageBlockText } from "@/lib/handwritten/pages";

// A region drawn on a page of a PDF import's Original view (SPEC.md §30)
// anchors by the PDF's page (`Source.page`) and the region. A source needs a
// row too: the first row that starts on that page, else the last row before
// it, else the document's first row. The quoted text is the page's label.

export type OriginalAnchor = { blockId: string; quotedText: string; page: number };

/** The anchor for a region on `page` of the document's stored PDF, or null
    when the document is not a PDF import or has no such page. */
export async function originalAnchor(documentId: string, page: number): Promise<OriginalAnchor | null> {
  const [doc] = await db.$queryRaw<{ pdf: boolean }[]>`
    SELECT ("richText" IS NOT NULL AND "importRev" IS NOT NULL AND "fileData" IS NOT NULL
            AND substring("fileData" from 1 for 5) = '\\x255044462d'::bytea) AS "pdf"
      FROM "Document" WHERE "id" = ${documentId}`;
  if (!doc?.pdf) return null;
  const rows = await db.block.findMany({
    where: { documentId },
    orderBy: { order: "asc" },
    select: { id: true, page: true },
  });
  if (rows.length === 0) return null;
  const last = rows.reduce((max, r) => Math.max(max, r.page ?? 0), 0);
  // The rows know the PDF's pages; a page past the last one a row names can
  // still be a page of the PDF (a last page of figures alone), within reason.
  if (page < 1 || page > last + 50) return null;
  const on = rows.find((r) => r.page === page);
  const before = rows.findLast((r) => r.page !== null && r.page < page);
  return { blockId: (on ?? before ?? rows[0]).id, quotedText: pageBlockText(page), page };
}
