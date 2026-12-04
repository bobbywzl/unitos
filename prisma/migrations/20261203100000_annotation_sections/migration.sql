-- Annotation sections (SPEC.md §6): named groups of annotations, one account's
-- own, across its projects. Two new tables: no existing table, column, or row
-- changes. No foreign key and no cascade: nothing else's removal reaches
-- them. Deleting a section sets "deletedAt"; no code path deletes a row.
CREATE TABLE IF NOT EXISTS "AnnotationSection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT,
    "color" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "AnnotationSection_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AnnotationSection_userId_idx" ON "AnnotationSection"("userId");

CREATE TABLE IF NOT EXISTS "AnnotationSectionItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnnotationSectionItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AnnotationSectionItem_userId_noteId_key" ON "AnnotationSectionItem"("userId", "noteId");
CREATE INDEX IF NOT EXISTS "AnnotationSectionItem_sectionId_idx" ON "AnnotationSectionItem"("sectionId");
