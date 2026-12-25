-- Additive: the words selected inside the note a link starts on. Null on every existing row.
ALTER TABLE "DocLink" ADD COLUMN "fromNoteQuote" TEXT;
