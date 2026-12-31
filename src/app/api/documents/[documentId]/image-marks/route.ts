import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { OriginalMark } from "@/app/api/documents/[documentId]/original-marks/route";
import { notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { imageUrlOf } from "@/lib/original/image-anchor";
import { REGION_NOTE_SELECT, regionMark } from "@/lib/original/marks";

// The regions drawn on the images of a document (SPEC.md §30), for one
// project: the annotations and the notes whose source carries a region and
// stands on an image's row. A read; the page asks again after each save.

/** A region on an image: the image's row, and page 0. */
export type ImageMark = OriginalMark & { blockId: string };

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
        page: null,
        startTime: null,
        NOT: { region: { equals: Prisma.AnyNull } },
        note: { section: { notebookId }, status: "ACCEPTED", resolvedById: null },
      },
      orderBy: { id: "asc" },
      select: { id: true, noteId: true, blockId: true, region: true, note: { select: REGION_NOTE_SELECT } },
    }),
    // Where Add to notes lands: the project's first section.
    db.section.findFirst({
      where: { notebookId, hidden: false, parentId: null },
      orderBy: { order: "asc" },
      select: { id: true },
    }),
  ]);
  const rows =
    sources.length > 0
      ? await db.block.findMany({
          where: { documentId, id: { in: [...new Set(sources.map((s) => s.blockId))] }, type: "FIGURE" },
          select: { id: true, type: true, html: true, text: true },
        })
      : [];
  const images = new Set(rows.filter((row) => imageUrlOf(row) !== null).map((row) => row.id));
  const marks: ImageMark[] = sources.flatMap((s) => {
    const mark = images.has(s.blockId) ? regionMark(s) : null;
    return mark ? [{ ...mark, page: 0, blockId: s.blockId }] : [];
  });
  return NextResponse.json({ marks, sectionId: section?.id ?? null });
}
