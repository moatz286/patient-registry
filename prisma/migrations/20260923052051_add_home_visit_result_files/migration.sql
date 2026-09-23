-- CreateTable
CREATE TABLE "HomeVisitResultFile" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HomeVisitResultFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HomeVisitResultFile_requestId_idx" ON "HomeVisitResultFile"("requestId");

-- AddForeignKey
ALTER TABLE "HomeVisitResultFile" ADD CONSTRAINT "HomeVisitResultFile_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "HomeVisitRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
