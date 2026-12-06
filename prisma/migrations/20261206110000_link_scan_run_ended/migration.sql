-- When a run of Recommend links ended (SPEC.md §13). Additive: one nullable
-- column; no existing row changes. A row from before it reads as ended.
ALTER TABLE "LinkScanRun" ADD COLUMN "endedAt" TIMESTAMP(3);
