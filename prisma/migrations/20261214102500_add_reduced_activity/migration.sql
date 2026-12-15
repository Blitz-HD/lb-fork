-- AlterTable
ALTER TABLE "inactivityNotice" ADD COLUMN     "newRequirement" TEXT,
ADD COLUMN     "type" TEXT NOT NULL DEFAULT 'loa';