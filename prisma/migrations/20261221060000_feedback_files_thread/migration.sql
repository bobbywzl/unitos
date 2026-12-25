-- Feedback gains files and a conversation (SPEC.md §18). Additive: two new
-- columns (one with a default, one nullable) and one new table. Every stored
-- row keeps its message, photos and links as they are.
ALTER TABLE "Feedback" ADD COLUMN IF NOT EXISTS "files" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Feedback" ADD COLUMN IF NOT EXISTS "thread" JSONB;

CREATE TABLE IF NOT EXISTS "FeedbackFile" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeedbackFile_pkey" PRIMARY KEY ("id")
);
