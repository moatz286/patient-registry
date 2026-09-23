-- CreateTable
CREATE TABLE "PatientQrToken" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "consumedByOrgId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PatientQrToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PatientQrToken_codeHash_key" ON "PatientQrToken"("codeHash");

-- CreateIndex
CREATE INDEX "PatientQrToken_patientId_idx" ON "PatientQrToken"("patientId");

-- CreateIndex
CREATE INDEX "PatientQrToken_expiresAt_idx" ON "PatientQrToken"("expiresAt");

-- AddForeignKey
ALTER TABLE "PatientQrToken" ADD CONSTRAINT "PatientQrToken_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
