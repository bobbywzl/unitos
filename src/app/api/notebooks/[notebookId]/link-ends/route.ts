import { NextResponse } from "next/server";
import { notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { projectLinkEnds } from "@/lib/links/project-ends";

// The annotations and the notes a link can end on (SPEC.md §13):
// `GET /api/notebooks/[notebookId]/link-ends`. Viewer role. Every document
// of the project with the annotations and the notes that stand in it,
// newest first, PER_DOCUMENT at the most. The links panel lists them under
// Add link. No model runs and nothing is stored.
const PER_DOCUMENT = 40;

export async function GET(_req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const access = await notebookAccess(notebookId, "viewer");
  if (access instanceof NextResponse) return access;
  const attached = await db.notebookDocument.findMany({ where: { notebookId }, select: { documentId: true } });
  const ends = await projectLinkEnds(
    notebookId,
    attached.map((a) => a.documentId),
    PER_DOCUMENT,
  );
  return NextResponse.json({ ends });
}
