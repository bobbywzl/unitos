-- Additive: three columns on "User" for virtual accounts (lib/virtual.ts).
-- Every existing row takes the defaults (not virtual), so no account changes.
ALTER TABLE "User" ADD COLUMN "virtual" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "virtualIp" TEXT NOT NULL DEFAULT '';
ALTER TABLE "User" ADD COLUMN "virtualAdds" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "User_virtualIp_createdAt_idx" ON "User"("virtualIp", "createdAt");
