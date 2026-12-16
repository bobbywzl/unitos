-- When a reader accepted a link (SPEC.md §13). Additive: a nullable column,
-- no row is changed. Null = nobody accepted it, or the row is older.
ALTER TABLE "DocLink" ADD COLUMN "acceptedAt" TIMESTAMP(3);
