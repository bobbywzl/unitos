import { NextResponse } from "next/server";
import { bumpNotebook, notebookAccess } from "@/lib/collab";
import { recommendMentionLinksInProject } from "@/lib/links/recommend";

// Recommended links from mentions, for the whole project (SPEC.md §13,
// lib/links/recommend.ts): the annotations and notes written before a
// mention proposed a link at the save. The graph asks once when it opens.
// No model runs: the texts are matched against the titles.
export async function POST(_req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const access = await notebookAccess(notebookId, "editor");
  if (access instanceof NextResponse) return access;
  const linkCount = await recommendMentionLinksInProject(notebookId);
  if (linkCount > 0) await bumpNotebook(notebookId);
  return NextResponse.json({ linkCount });
}
