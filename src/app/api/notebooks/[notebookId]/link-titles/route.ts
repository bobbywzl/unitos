import { NextResponse } from "next/server";
import { z } from "zod";
import { notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { LINK_TITLE_MAX_IDS, writeLinkTitles } from "@/lib/links/link-title";
import { parseBody } from "@/lib/validate";

// The link titles of the links panel (SPEC.md §13). The panel sends the
// links it lists that have no description and no link title yet, and the
// answer is the titles written now.
//
//   POST /api/notebooks/[notebookId]/link-titles  { linkIds }
//     → { titles: { <linkId>: <title> } }
//
// Only links between documents of this project are titled. A link left out
// of the answer keeps its quote's first words.

export const maxDuration = 60;

const schema = z.object({ linkIds: z.array(z.string().min(1)).min(1).max(LINK_TITLE_MAX_IDS) });

export async function POST(req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const { data, error } = await parseBody(req, schema);
  if (error) return error;
  const access = await notebookAccess(notebookId, "viewer");
  if (access instanceof NextResponse) return access;
  const attached = await db.notebookDocument.findMany({ where: { notebookId }, select: { documentId: true } });
  const titles = await writeLinkTitles(
    data.linkIds,
    attached.map((a) => a.documentId),
    access.user.id,
  );
  return NextResponse.json({ titles });
}
