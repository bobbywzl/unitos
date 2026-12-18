import { NextResponse } from "next/server";
import { z } from "zod";
import { notebookAccess } from "@/lib/collab";
import { type ChatTurn, parseStoredConversation, parseTranscript } from "@/lib/conversation";
import { db } from "@/lib/db";
import { parseRegion, type Region } from "@/lib/video/types";

// The regions drawn on the pages of a PDF import's Original view (SPEC.md
// §30), for one project: the annotations and the notes whose source carries
// a page and a region. A read; the view asks again after each save.

export type OriginalMark = {
  sourceId: string;
  noteId: string;
  kind: "assistant" | "explain" | "comment" | "highlight" | "note";
  color: string | null; // highlight only
  // The conversation the region's card opens with: an assistant
  // conversation's turns, or Explain's output and the turns after it.
  turns?: ChatTurn[];
  page: number;
  region: Region;
};

const querySchema = z.object({ notebookId: z.string().min(1) });

export async function GET(req: Request, ctx: { params: Promise<{ documentId: string }> }) {
  const { documentId } = await ctx.params;
  const query = querySchema.safeParse({ notebookId: new URL(req.url).searchParams.get("notebookId") });
  if (!query.success) return NextResponse.json({ marks: [], sectionId: null });
  const { notebookId } = query.data;
  const access = await notebookAccess(notebookId, "viewer");
  if (access instanceof NextResponse) return access;

  const [sources, section] = await Promise.all([
    db.source.findMany({
      where: {
        documentId,
        page: { not: null },
        note: { section: { notebookId }, status: "ACCEPTED", resolvedById: null },
      },
      orderBy: { id: "asc" },
      select: {
        id: true,
        noteId: true,
        page: true,
        region: true,
        note: {
          select: { color: true, derivationType: true, content: true, conversation: true, section: { select: { hidden: true } } },
        },
      },
    }),
    // Where Add to notes lands: the project's first section.
    db.section.findFirst({
      where: { notebookId, hidden: false, parentId: null },
      orderBy: { order: "asc" },
      select: { id: true },
    }),
  ]);
  const marks: OriginalMark[] = sources.flatMap((s) => {
    const region = parseRegion(s.region);
    if (!region || s.page === null) return [];
    const kind: OriginalMark["kind"] = !s.note.section.hidden
      ? "note"
      : s.note.derivationType === "SYNTHESIS"
        ? "assistant"
        : s.note.derivationType === "EXPLAIN"
          ? "explain"
          : s.note.color !== null
            ? "highlight"
            : "comment";
    const turns: ChatTurn[] | undefined =
      kind === "assistant"
        ? parseTranscript(s.note.content)
        : kind === "explain"
          ? [{ role: "assistant", content: s.note.content }, ...parseStoredConversation(s.note.conversation)]
          : undefined;
    return [{ sourceId: s.id, noteId: s.noteId, kind, color: s.note.color, page: s.page, region, turns }];
  });
  return NextResponse.json({ marks, sectionId: section?.id ?? null });
}
