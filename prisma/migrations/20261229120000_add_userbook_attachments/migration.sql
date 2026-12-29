-- CreateTable
CREATE TABLE "userBookAttachment" (
    "id" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "filename" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "userBookAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "userBookAttachment_entryId_idx" ON "userBookAttachment"("entryId");

-- AddForeignKey
ALTER TABLE "userBookAttachment" ADD CONSTRAINT "userBookAttachment_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "userBook"("id") ON DELETE CASCADE ON UPDATE CASCADE;