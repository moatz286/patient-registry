-- Document-based identity verification: a patient's own identity document
-- (e.g. a national ID card photo), submitted by a facility and reviewed by
-- a registry admin. The file bytes live in Cloud Storage, never in this
-- table. identityVerifiedAt on Patient is set only by an explicit approval.

-- CreateEnum
CREATE TYPE "IdentityDocumentType" AS ENUM ('NATIONAL_ID_FRONT', 'NATIONAL_ID_BACK', 'PASSPORT', 'OTHER');

-- CreateEnum
CREATE TYPE "IdentityDocumentStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "identityVerifiedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "IdentityDocument" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "documentType" "IdentityDocumentType" NOT NULL,
    "storagePath" TEXT NOT NULL,
    "status" "IdentityDocumentStatus" NOT NULL DEFAULT 'PENDING',
    "uploadedByOrgId" TEXT NOT NULL,
    "uploadedByActorId" TEXT,
    "reviewedByStaffUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdentityDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IdentityDocument_patientId_idx" ON "IdentityDocument"("patientId");

-- CreateIndex
CREATE INDEX "IdentityDocument_status_idx" ON "IdentityDocument"("status");

-- AddForeignKey
ALTER TABLE "IdentityDocument" ADD CONSTRAINT "IdentityDocument_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
