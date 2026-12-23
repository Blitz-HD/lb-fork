-- AlterTable
ALTER TABLE "workspaceMember" ADD COLUMN "suspendedUntil" TIMESTAMP(3);
ALTER TABLE "workspaceMember" ADD COLUMN "suspensionReason" TEXT;