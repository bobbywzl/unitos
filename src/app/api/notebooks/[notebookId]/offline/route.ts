import { NextResponse } from "next/server";
import { authEnabled } from "@/lib/auth";
import { notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { premiumActive } from "@/lib/tiers";

// What a project's offline copy holds (SPEC.md §17): the
// title, the section count, and the documents, one reader page each. The
// browser fetches those pages and their images into its cache
// (lib/offline/saved.ts). This route is the gate: an account with no tier (the
// trial ended, none chosen) gets 403, so no copy is made. Unitos Premium and
// Unitos Ultra both save; the tiers differ in how many documents' audio a
// month goes with the copies (lib/offline/audio-limit.ts).
export async function GET(_req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const access = await notebookAccess(notebookId, "viewer");
  if (access instanceof NextResponse) return access;
  const t = await serverT();
  if (authEnabled() && !premiumActive(access.user)) {
    return NextResponse.json({ error: t("api.offlineNeedsTier") }, { status: 403 });
  }
  const notebook = await db.notebook.findUnique({
    where: { id: notebookId },
    select: {
      title: true,
      _count: { select: { sections: { where: { hidden: false } } } },
      documents: {
        orderBy: { document: { createdAt: "asc" } },
        select: { document: { select: { id: true, title: true, video: { select: { id: true } } } } },
      },
    },
  });
  if (!notebook) return NextResponse.json({ error: t("api.corpusNotFound") }, { status: 404 });
  return NextResponse.json({
    title: notebook.title,
    sectionCount: notebook._count.sections,
    documents: notebook.documents.map((nd) => ({
      id: nd.document.id,
      title: nd.document.title,
      hasVideo: nd.document.video !== null,
    })),
  });
}
