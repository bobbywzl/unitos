import { NextResponse } from "next/server";
import { z } from "zod";
import { notebookAccess } from "@/lib/collab";
import { currentLang } from "@/lib/i18n/server";
import { findSimilarLinks } from "@/lib/links/similar";
import { parseBody } from "@/lib/validate";

// Similar links (SPEC.md §13): the one small run a link the reader made
// gets (lib/links/similar.ts). The page that made the link calls this once
// the link is stored.
//
//   POST /api/links/[linkId]/similar  { notebookId }
//     → { linkCount, skipped? }
//
// The run does not stop when the reader leaves the page: what it found is
// in the graph the next time it opens.

export const maxDuration = 300;

const schema = z.object({ notebookId: z.string().min(1) });

export async function POST(req: Request, ctx: { params: Promise<{ linkId: string }> }) {
  const { linkId } = await ctx.params;
  const { data, error } = await parseBody(req, schema);
  if (error) return error;
  const access = await notebookAccess(data.notebookId, "editor");
  if (access instanceof NextResponse) return access;
  const result = await findSimilarLinks({
    linkId,
    notebookId: data.notebookId,
    userId: access.user.id,
    lang: await currentLang(),
  });
  return NextResponse.json(result);
}
