-- The link title (SPEC.md §13): the phrase AI writes for a link with no
-- description. Additive: a nullable column, no row is changed.
ALTER TABLE "DocLink" ADD COLUMN "title" TEXT;
