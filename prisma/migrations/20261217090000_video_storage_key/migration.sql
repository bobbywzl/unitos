-- The file store's key of a recording's bytes (lib/file-store.ts). Additive:
-- null on every row there is, whose bytes stay in VideoChunk.
ALTER TABLE "VideoAsset" ADD COLUMN IF NOT EXISTS "storageKey" TEXT;
