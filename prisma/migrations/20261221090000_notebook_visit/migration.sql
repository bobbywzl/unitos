-- An account's visits to a project (SPEC.md §12, lib/visit.ts), for the
-- change bars. Additive: one new table, no existing row or column changes.
CREATE TABLE IF NOT EXISTS "NotebookVisit" (
    "id" TEXT NOT NULL,
    "notebookId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "visitAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "awayFrom" TIMESTAMP(3),

    CONSTRAINT "NotebookVisit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "NotebookVisit_notebookId_userId_key" ON "NotebookVisit"("notebookId", "userId");

DO $$ BEGIN
  ALTER TABLE "NotebookVisit" ADD CONSTRAINT "NotebookVisit_notebookId_fkey" FOREIGN KEY ("notebookId") REFERENCES "Notebook"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
