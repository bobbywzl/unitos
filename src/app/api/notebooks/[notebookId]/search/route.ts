import { NextResponse } from "next/server";
import { notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { searchWords, snippetOf, type TextHit } from "@/lib/graph/search";

// The graph assistant's search over the documents' text (SPEC.md §22):
// `GET /api/notebooks/[notebookId]/search?q=`. Viewer role. The blocks of
// the project's documents that hold every word typed, whatever the case,
// in document order: at most PER_DOCUMENT passages a document and HITS in
// all, each cut to one row around its first matched word. No model runs and
// nothing is stored. The titles and the links are matched in the browser
// (lib/graph/search.ts).
const HITS = 12;
const PER_DOCUMENT = 3;
const SCAN = 400;

export async function GET(req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const access = await notebookAccess(notebookId, "viewer");
  if (access instanceof NextResponse) return access;
  const words = searchWords(new URL(req.url).searchParams.get("q") ?? "");
  if (words.length === 0) return NextResponse.json({ hits: [] });

  const attached = await db.notebookDocument.findMany({
    where: { notebookId },
    select: { document: { select: { id: true, title: true } } },
  });
  const titles = new Map(attached.map((a) => [a.document.id, a.document.title]));
  const blocks = await db.block.findMany({
    where: {
      documentId: { in: [...titles.keys()] },
      // The player and a page number hold no words of the document.
      type: { notIn: ["VIDEO", "PAGE", "SEPARATOR"] },
      AND: words.map((w) => ({ text: { contains: w, mode: "insensitive" as const } })),
    },
    orderBy: [{ documentId: "asc" }, { order: "asc" }],
    select: { id: true, documentId: true, text: true },
    take: SCAN,
  });

  const perDocument = new Map<string, number>();
  const hits: TextHit[] = [];
  for (const block of blocks) {
    const title = titles.get(block.documentId) ?? "";
    // The title's own block is the title's row.
    if (block.text.trim() === title.trim()) continue;
    const n = perDocument.get(block.documentId) ?? 0;
    if (n >= PER_DOCUMENT) continue;
    perDocument.set(block.documentId, n + 1);
    hits.push({ blockId: block.id, documentId: block.documentId, title, snippet: snippetOf(block.text, words) });
  }
  // Every document that holds the words shows before a document's second row.
  const rank = new Map<string, number>();
  const ordered = hits
    .map((hit) => {
      const n = rank.get(hit.documentId) ?? 0;
      rank.set(hit.documentId, n + 1);
      return { hit, n };
    })
    .sort((a, b) => a.n - b.n)
    .slice(0, HITS)
    .map((r) => r.hit);
  return NextResponse.json({ hits: ordered });
}
