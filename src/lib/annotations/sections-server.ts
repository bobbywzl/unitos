import { db } from "@/lib/db";
import type { AnnotationSectionsState } from "@/lib/annotations/sections";

/** The account's sections and where it placed its annotations. */
export async function sectionsState(userId: string): Promise<AnnotationSectionsState> {
  const sections = await db.annotationSection.findMany({
    where: { userId, deletedAt: null },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    select: { id: true, title: true, kind: true, color: true },
  });
  const rows = sections.length
    ? await db.annotationSectionItem.findMany({
        where: { userId, sectionId: { in: sections.map((s) => s.id) } },
        select: { noteId: true, sectionId: true },
      })
    : [];
  return { sections, items: Object.fromEntries(rows.map((r) => [r.noteId, r.sectionId])) };
}

