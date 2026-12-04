-- Breakwork is removed (SPEC.md §32) and the owner asked for its stored data
-- to be deleted (2026-12-04). This empties every stored structure and the
-- admin's model choice for the Breakwork assistant. Nothing else is touched:
-- no document, block, note, annotation, or link changes.
-- The column itself stays, empty: the deployment that is live while this
-- runs still selects it, and a dropped column would fail its queries until
-- the new deployment is live. A later migration can drop it.
UPDATE "NotebookDocument" SET "structure" = NULL WHERE "structure" IS NOT NULL;
DELETE FROM "FeatureModel" WHERE "feature" = 'structure';
