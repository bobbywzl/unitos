import { NextResponse } from "next/server";
import { notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";

// Which document of the project holds a block (SPEC.md §7): a ¶ chip in an
// answer can cite a block of another document than the open one, and the
// reader opens that document at the block. Reads only.
export async function GET(req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const access = await notebookAccess(notebookId, "viewer");
  if (access instanceof NextResponse) return access;
  const blockId = new URL(req.url).searchParams.get("blockId") ?? "";
  if (!blockId || blockId.length > 64) return NextResponse.json({ documentId: null });
  const block = await db.block.findFirst({
    where: { id: blockId, document: { notebooks: { some: { notebookId } } } },
    select: { documentId: true },
  });
  return NextResponse.json({ documentId: block?.documentId ?? null });
}
