-- Additive: a new table for invitations. No existing row changes.
CREATE TABLE "Invitation" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "notebookId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "CollabRole" NOT NULL DEFAULT 'EDITOR',
    "invitedById" TEXT,
    "emailedAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),
    "opens" INTEGER NOT NULL DEFAULT 0,
    "joinedAt" TIMESTAMP(3),
    "joinedUserId" TEXT,
    "newAccount" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Invitation_token_key" ON "Invitation"("token");
CREATE INDEX "Invitation_invitedById_idx" ON "Invitation"("invitedById");
CREATE INDEX "Invitation_notebookId_email_idx" ON "Invitation"("notebookId", "email");
CREATE INDEX "Invitation_createdAt_idx" ON "Invitation"("createdAt");

-- The shares made before this table: one invitation each, with no email
-- sent, so the admin's Invitations page counts them. NotebookCollaborator
-- rows are read, never changed.
INSERT INTO "Invitation" ("id", "token", "notebookId", "email", "role", "invitedById", "createdAt")
SELECT 'inv_' || c."id", md5(random()::text || c."id") || md5(c."id" || clock_timestamp()::text),
       c."notebookId", c."email", c."role", c."addedById", c."createdAt"
FROM "NotebookCollaborator" c;
