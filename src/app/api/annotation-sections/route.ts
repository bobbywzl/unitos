import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { noteAccess } from "@/lib/collab";
import { db } from "@/lib/db";
import { serverT } from "@/lib/i18n/server";
import { SECTION_COLORS, SECTION_KINDS, sectionTitleSchema } from "@/lib/annotations/sections";
import { sectionsState } from "@/lib/annotations/sections-server";
import { parseBody } from "@/lib/validate";

// Annotation sections (SPEC.md §6): one account's own, across its projects.

export async function GET() {
  const t = await serverT();
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: t("common.signInToContinue") }, { status: 401 });
  return NextResponse.json(await sectionsState(user.id));
}

const createSchema = z.object({
  title: sectionTitleSchema,
  kind: z.enum(SECTION_KINDS).nullish(),
  // A highlight color's label: one per color; a second one renames the first.
  color: z.enum(SECTION_COLORS).nullish(),
  // The annotation to place in the new section.
  noteId: z.string().min(1).nullish(),
});

export async function POST(req: Request) {
  const t = await serverT();
  const { data, error } = await parseBody(req, createSchema);
  if (error) return error;
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: t("common.signInToContinue") }, { status: 401 });
  if (data.noteId) {
    const access = await noteAccess(data.noteId, "viewer");
    if (access instanceof NextResponse) return access;
  }

  if (data.color) {
    const label = await db.annotationSection.findFirst({
      where: { userId: user.id, color: data.color, deletedAt: null },
    });
    if (label) {
      const renamed = await db.annotationSection.update({ where: { id: label.id }, data: { title: data.title } });
      return NextResponse.json(renamed);
    }
  }
  const order = await db.annotationSection.count({ where: { userId: user.id } });
  const section = await db.annotationSection.create({
    data: {
      userId: user.id,
      title: data.title,
      kind: data.color ? "highlight" : (data.kind ?? null),
      color: data.color ?? null,
      order,
    },
  });
  if (data.noteId && !data.color) {
    await db.annotationSectionItem.upsert({
      where: { userId_noteId: { userId: user.id, noteId: data.noteId } },
      create: { userId: user.id, noteId: data.noteId, sectionId: section.id },
      update: { sectionId: section.id },
    });
  }
  return NextResponse.json(section, { status: 201 });
}
