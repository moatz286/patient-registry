-- OTP login is "by national ID" per spec, not by phone (the code is only
-- ever sent to the phone on file). OtpRequest is now keyed by patientId, and
-- Patient.phoneHash is no longer unique — a guardian and their dependents
-- can legitimately share one phone.

-- DropIndex
DROP INDEX "OtpRequest_phoneHash_purpose_idx";

-- DropIndex
DROP INDEX "Patient_phoneHash_key";

-- AlterTable
ALTER TABLE "OtpRequest" DROP COLUMN "phoneHash",
ADD COLUMN     "patientId" TEXT NOT NULL;

-- CreateIndex
CREATE INDEX "OtpRequest_patientId_purpose_idx" ON "OtpRequest"("patientId", "purpose");

-- CreateIndex
CREATE INDEX "Patient_phoneHash_idx" ON "Patient"("phoneHash");

-- AddForeignKey
ALTER TABLE "OtpRequest" ADD CONSTRAINT "OtpRequest_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
