-- A region drawn on a page of a PDF import's Original view (SPEC.md §30):
-- the PDF's page. Additive: null for every existing source.
ALTER TABLE "Source" ADD COLUMN "page" INTEGER;
