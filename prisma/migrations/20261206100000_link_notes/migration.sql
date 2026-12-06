-- Links with an annotation or a note at an end, a from end that is the whole
-- document, and the dismissed mention links (SPEC.md §13). Additive: three
-- nullable or defaulted columns and one new table; no existing row changes.
ALTER TABLE "DocLink" ADD COLUMN "fromNoteId" TEXT;
ALTER TABLE "DocLink" ADD COLUMN "toNoteId" TEXT;
ALTER TABLE "DocLink" ADD COLUMN "fromWhole" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "DocLink_fromNoteId_idx" ON "DocLink"("fromNoteId");
CREATE INDEX "DocLink_toNoteId_idx" ON "DocLink"("toNoteId");

CREATE TABLE "LinkDismissal" (
    "id" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "toDocumentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LinkDismissal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LinkDismissal_noteId_toDocumentId_key" ON "LinkDismissal"("noteId", "toDocumentId");
