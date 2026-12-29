-- Additive: a new table that counts the documents an account saved audio
-- for in a month. No existing row changes.
CREATE TABLE "OfflineAudio" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "makes" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfflineAudio_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OfflineAudio_userId_documentId_month_key" ON "OfflineAudio"("userId", "documentId", "month");
CREATE INDEX "OfflineAudio_userId_month_idx" ON "OfflineAudio"("userId", "month");
