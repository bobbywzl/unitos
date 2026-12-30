import { NextResponse } from "next/server";
import { z } from "zod";
import { authEnabled } from "@/lib/auth";
import { bumpNotebook, notebookAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { writeSharedShape } from "@/lib/graph/shared-shape";
import { parseStructure } from "@/lib/graph/structure";
import { parseBody } from "@/lib/validate";

// The shared shape of the graph (SPEC.md §13): an editor moved a node,
// pressed Arrange, gave a structure, or took one of those back. The shape
// is kept whole and every open graph of the project slides to it. It moves
// nodes and changes no document, link, note, or annotation.
const putSchema = z.object({
  // null = the grid arranges itself.
  places: z
    .record(z.string().min(1), z.object({ x: z.number().finite(), y: z.number().finite() }))
    .nullable()
    .refine((p) => p === null || Object.keys(p).length <= 5000, { message: "Too many places" }),
  // A GraphStructure; null = the grid.
  structure: z.unknown().nullable(),
});

export async function PUT(req: Request, ctx: { params: Promise<{ notebookId: string }> }) {
  const { notebookId } = await ctx.params;
  const access = await notebookAccess(notebookId, "editor");
  if (access instanceof NextResponse) return access;
  const { data, error } = await parseBody(req, putSchema);
  if (error) return error;
  const places = data.places && Object.keys(data.places).length > 0 ? data.places : null;
  const structure = data.structure === null ? null : parseStructure(data.structure);
  const shared =
    authEnabled() && (await db.notebookCollaborator.count({ where: { notebookId } })) > 0;
  const at = await writeSharedShape(notebookId, access.user.id || null, { places, structure }, shared);
  await bumpNotebook(notebookId);
  return NextResponse.json({ at });
}
