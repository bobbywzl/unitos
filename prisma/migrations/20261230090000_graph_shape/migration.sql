-- The shape of a project's graph that its people share (SPEC.md §13,
-- lib/graph/shared-shape.ts). Additive: one new table, no existing row or
-- column changes.
CREATE TABLE IF NOT EXISTS "NotebookGraphShape" (
    "id" TEXT NOT NULL,
    "notebookId" TEXT NOT NULL,
    "places" JSONB,
    "structure" JSONB,
    "userId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotebookGraphShape_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "NotebookGraphShape_notebookId_key" ON "NotebookGraphShape"("notebookId");

DO $$ BEGIN
  ALTER TABLE "NotebookGraphShape" ADD CONSTRAINT "NotebookGraphShape_notebookId_fkey" FOREIGN KEY ("notebookId") REFERENCES "Notebook"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
