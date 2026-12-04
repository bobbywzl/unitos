import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { sectionTitleSchema } from "@/lib/annotations/sections";
import { parseBody } from "@/lib/validate";

async function own(sectionId: string) {
  const t = await serverT();
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: t("common.signInToContinue") }, { status: 401 });
  const section = await db.annotationSection.findUnique({ where: { id: sectionId } });
  if (!section || section.userId !== user.id || section.deletedAt) {
    return NextResponse.json({ error: t("api.sectionNotFound") }, { status: 404 });
  }
  return section;
}

const patchSchema = z.object({ title: sectionTitleSchema });

export async function PATCH(req: Request, props: { params: Promise<{ sectionId: string }> }) {
  const { sectionId } = await props.params;
  const { data, error } = await parseBody(req, patchSchema);
  if (error) return error;
  const section = await own(sectionId);
  if (section instanceof NextResponse) return section;
  return NextResponse.json(await db.annotationSection.update({ where: { id: sectionId }, data: { title: data.title } }));
}

// Deleting a section keeps every annotation: they list where they listed
// before. The row stays, with deletedAt set.
export async function DELETE(_req: Request, props: { params: Promise<{ sectionId: string }> }) {
  const { sectionId } = await props.params;
  const section = await own(sectionId);
  if (section instanceof NextResponse) return section;
  await db.annotationSection.update({ where: { id: sectionId }, data: { deletedAt: new Date() } });
  return NextResponse.json({ ok: true });
}
