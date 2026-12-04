import { NextResponse } from "next/server";
import { z } from "zod";
import { noteAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { parseBody } from "@/lib/validate";

// Place an annotation in one of the account's sections, or take it out
// (sectionId null). The annotation itself never changes.
const schema = z.object({
  noteId: z.string().min(1),
  sectionId: z.string().min(1).nullable(),
});

export async function POST(req: Request) {
  const t = await serverT();
  const { data, error } = await parseBody(req, schema);
  if (error) return error;
  const access = await noteAccess(data.noteId, "viewer");
  if (access instanceof NextResponse) return access;
  const userId = access.user.id;

  if (data.sectionId === null) {
    await db.annotationSectionItem.deleteMany({ where: { userId, noteId: data.noteId } });
    return NextResponse.json({ ok: true });
  }
  const section = await db.annotationSection.findUnique({ where: { id: data.sectionId } });
  if (!section || section.userId !== userId || section.deletedAt || section.color) {
    return NextResponse.json({ error: t("api.sectionNotFound") }, { status: 404 });
  }
  await db.annotationSectionItem.upsert({
    where: { userId_noteId: { userId, noteId: data.noteId } },
    create: { userId, noteId: data.noteId, sectionId: data.sectionId },
    update: { sectionId: data.sectionId },
  });
  return NextResponse.json({ ok: true });
}
