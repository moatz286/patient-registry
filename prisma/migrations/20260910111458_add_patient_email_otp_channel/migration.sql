-- AlterTable
ALTER TABLE "OtpRequest" ADD COLUMN     "channel" TEXT NOT NULL DEFAULT 'whatsapp';

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "emailEncrypted" JSONB;
