-- CreateTable
CREATE TABLE "PatientRegistrationOtp" (
    "id" TEXT NOT NULL,
    "nationalIdHash" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "channel" TEXT NOT NULL DEFAULT 'whatsapp',
    "pendingDetailsEncrypted" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PatientRegistrationOtp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PatientRegistrationOtp_nationalIdHash_idx" ON "PatientRegistrationOtp"("nationalIdHash");
