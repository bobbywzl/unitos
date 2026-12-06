-- Speaker voices (SPEC.md §6, Voice): who speaks each block of a document
-- that is a conversation, found when Read aloud first reads it. Additive:
-- one nullable column, no row changed.
ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "speakerVoices" JSONB;
