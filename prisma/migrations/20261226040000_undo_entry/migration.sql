-- Additive: a new table for the graph's Undo. No existing row changes.
CREATE TABLE "UndoEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),

    CONSTRAINT "UndoEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "UndoEntry_createdAt_idx" ON "UndoEntry"("createdAt");
