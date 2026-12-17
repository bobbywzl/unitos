-- An add the reader stopped (SPEC.md §15). Additive: one new table, no
-- existing row or column changes.
CREATE TABLE IF NOT EXISTS "AddCancel" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AddCancel_pkey" PRIMARY KEY ("id")
);
