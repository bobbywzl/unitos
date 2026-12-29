import { NextResponse } from "next/server";
import { loadProjectAnnotations } from "@/lib/annotations/load";
import { notebookAccess } from "@/lib/collab";

// The project's annotations, one group per document, each in the document's
// order (lib/annotations/load.ts): what the Annotations tab lists under All
// (SPEC.md §6). GET (viewer). Read only.
export async function GET(_req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const access = await notebookAccess(notebookId, "viewer");
  if (access instanceof NextResponse) return access;
  const project = await loadProjectAnnotations(notebookId, access.user);
  if (!project) return NextResponse.json({ ok: false }, { status: 404 });
  return NextResponse.json({ groups: project.groups });
}
