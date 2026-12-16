-- Similar links (SPEC.md §13): the recommended links proposed from a link
-- the reader made. similarToId, on a recommended link: the link it was
-- proposed from. similarAt, on a link the reader made: when its one run
-- started. Additive: two nullable columns, no row is changed.
ALTER TABLE "DocLink" ADD COLUMN "similarToId" TEXT;
ALTER TABLE "DocLink" ADD COLUMN "similarAt" TIMESTAMP(3);
