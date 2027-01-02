import { db } from "@/lib/db";
import { pageBlockText, storedPageWords } from "@/lib/handwritten/pages";
import { joinWords, regionQuote, rowOfWords, wordsInRegion } from "@/lib/original/words";
import type { Region } from "@/lib/video/types";

// A region drawn on a page of a PDF import's Original view (SPEC.md §30)
// anchors by the PDF's page (`Source.page`) and the region. A source needs a
// row and a quote too. With the region: the quote is the words the PDF holds
// under the region, and the row is the row of that page that holds them.
// With no words under it (a figure, a scanned page), and with no region: the
// first row that starts on that page, else the last row before it, else the
// document's first row, and the quote is the page's label.

export type OriginalAnchor = {
  blockId: string;
  quotedText: string;
  page: number;
  /** The words the PDF holds under the region, whole; "" when it holds none. */
  words: string;
};

/** The words the document's stored PDF holds under the region on `page`;
    "" when it holds none or its text cannot be read. */
export async function regionWords(documentId: string, page: number, region: Region): Promise<string> {
  try {
    const read = await storedPageWords(documentId, page);
    if (!read) return "";
    return joinWords(wordsInRegion(read.words, region, read.aspect));
  } catch (err) {
    console.warn(`[original] page words failed (page ${page}):`, err);
    return "";
  }
}

/** The anchor for a region on `page` of the document's stored PDF, or null
    when the document is not a PDF import or has no such page. */
export async function originalAnchor(documentId: string, page: number, region?: Region): Promise<OriginalAnchor | null> {
  const [doc] = await db.$queryRaw<{ pdf: boolean }[]>`
    SELECT ("richText" IS NOT NULL AND "importRev" IS NOT NULL AND "fileData" IS NOT NULL
            AND substring("fileData" from 1 for 5) = '\\x255044462d'::bytea) AS "pdf"
      FROM "Document" WHERE "id" = ${documentId}`;
  if (!doc?.pdf) return null;
  const rows = await db.block.findMany({
    where: { documentId },
    orderBy: { order: "asc" },
    select: { id: true, page: true, text: true },
  });
  if (rows.length === 0) return null;
  const last = rows.reduce((max, r) => Math.max(max, r.page ?? 0), 0);
  // The rows know the PDF's pages; a page past the last one a row names can
  // still be a page of the PDF (a last page of figures alone), within reason.
  if (page < 1 || page > last + 50) return null;
  const on = rows.find((r) => r.page === page);
  const before = rows.findLast((r) => r.page !== null && r.page < page);
  const first = on ?? before ?? rows[0];
  const words = region ? await regionWords(documentId, page, region) : "";
  if (!words) return { blockId: first.id, quotedText: pageBlockText(page), page, words: "" };
  // The page's rows, and the row before them: a paragraph that runs over the
  // page break starts on the page before.
  let at = 0;
  const paged = rows.map((r) => ({ row: r, page: (at = r.page ?? at) }));
  const row =
    rowOfWords(paged.filter((r) => r.page === page).map((r) => r.row), words) ??
    rowOfWords(paged.filter((r) => r.page === page - 1).map((r) => r.row), words);
  return { blockId: (row ?? first).id, quotedText: regionQuote(words), page, words };
}
