-- The context line of each end of a link (SPEC.md §22, lib/graph/stitch.ts).
-- Additive: two nullable columns, no existing row or column changes. A link
-- made before this has none and draws as it did.
ALTER TABLE "DocLink" ADD COLUMN IF NOT EXISTS "fromContext" TEXT;
ALTER TABLE "DocLink" ADD COLUMN IF NOT EXISTS "toContext" TEXT;
