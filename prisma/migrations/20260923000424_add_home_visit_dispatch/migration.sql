-- CreateEnum
CREATE TYPE "TechnicianStatus" AS ENUM ('PENDING_VERIFICATION', 'ACTIVE', 'REJECTED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "TechnicianDocumentType" AS ENUM ('LICENSE', 'DIPLOMA', 'EXPERIENCE_CERTIFICATE');

-- CreateEnum
CREATE TYPE "TechnicianDocumentStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "HomeVisitServiceType" AS ENUM ('ULTRASOUND', 'CATHETER_PLACEMENT');

-- CreateEnum
CREATE TYPE "HomeVisitUrgency" AS ENUM ('ROUTINE', 'EMERGENCY');

-- CreateEnum
CREATE TYPE "HomeVisitStatus" AS ENUM ('REQUESTED', 'MATCHED', 'EN_ROUTE', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'UNMATCHED');

-- CreateEnum
CREATE TYPE "HomeVisitOfferResponse" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "HomeVisitPriceTier" AS ENUM ('TECHNICIAN_OWNED_SCANNER', 'PLATFORM_ARRANGED');

-- CreateEnum
CREATE TYPE "PaymentPurpose" AS ENUM ('HOME_VISIT_FEE');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING_OTP', 'PROCESSING', 'COMPLETED', 'FAILED');

-- AlterEnum
ALTER TYPE "ActorType" ADD VALUE 'TECHNICIAN';

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "fcmToken" TEXT;

-- CreateTable
CREATE TABLE "Technician" (
    "id" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "phoneHash" TEXT NOT NULL,
    "phoneEncrypted" JSONB NOT NULL,
    "phoneVerifiedAt" TIMESTAMP(3),
    "email" TEXT,
    "licenseNumber" TEXT NOT NULL,
    "status" "TechnicianStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "statusReason" TEXT,
    "hasPortableScanner" BOOLEAN NOT NULL DEFAULT false,
    "isAvailable" BOOLEAN NOT NULL DEFAULT false,
    "isEmergencyPool" BOOLEAN NOT NULL DEFAULT false,
    "rating" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalReviews" INTEGER NOT NULL DEFAULT 0,
    "lastKnownLat" DOUBLE PRECISION,
    "lastKnownLng" DOUBLE PRECISION,
    "lastLocationAt" TIMESTAMP(3),
    "fcmToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Technician_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TechnicianDocument" (
    "id" TEXT NOT NULL,
    "technicianId" TEXT NOT NULL,
    "documentType" "TechnicianDocumentType" NOT NULL,
    "storagePath" TEXT NOT NULL,
    "status" "TechnicianDocumentStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedByStaffUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TechnicianDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TechnicianOtpRequest" (
    "id" TEXT NOT NULL,
    "technicianId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "channel" TEXT NOT NULL DEFAULT 'whatsapp',

    CONSTRAINT "TechnicianOtpRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HomeVisitRequest" (
    "id" TEXT NOT NULL,
    "patientId" TEXT,
    "requestingOrgId" TEXT,
    "serviceType" "HomeVisitServiceType" NOT NULL,
    "ultrasoundArea" TEXT,
    "urgency" "HomeVisitUrgency" NOT NULL,
    "status" "HomeVisitStatus" NOT NULL DEFAULT 'REQUESTED',
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "addressEncrypted" JSONB NOT NULL,
    "technicianId" TEXT,
    "priceTier" "HomeVisitPriceTier" NOT NULL,
    "price" DOUBLE PRECISION,
    "paymentId" TEXT,
    "slaDeadline" TIMESTAMP(3) NOT NULL,
    "slaBreached" BOOLEAN NOT NULL DEFAULT false,
    "resultsUploadedAt" TIMESTAMP(3),
    "rating" INTEGER,
    "ratingComment" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HomeVisitRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HomeVisitOffer" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "technicianId" TEXT NOT NULL,
    "response" "HomeVisitOfferResponse" NOT NULL DEFAULT 'PENDING',
    "offeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HomeVisitOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "purpose" "PaymentPurpose" NOT NULL DEFAULT 'HOME_VISIT_FEE',
    "amount" DOUBLE PRECISION NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING_OTP',
    "accountId" TEXT NOT NULL,
    "referenceId" TEXT NOT NULL,
    "transactionId" TEXT,
    "confirmAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastResponseCode" TEXT,
    "lastResponseMessage" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Technician_phoneHash_key" ON "Technician"("phoneHash");

-- CreateIndex
CREATE UNIQUE INDEX "Technician_email_key" ON "Technician"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Technician_licenseNumber_key" ON "Technician"("licenseNumber");

-- CreateIndex
CREATE INDEX "Technician_status_idx" ON "Technician"("status");

-- CreateIndex
CREATE INDEX "Technician_isAvailable_isEmergencyPool_idx" ON "Technician"("isAvailable", "isEmergencyPool");

-- CreateIndex
CREATE INDEX "TechnicianDocument_technicianId_idx" ON "TechnicianDocument"("technicianId");

-- CreateIndex
CREATE INDEX "TechnicianDocument_status_idx" ON "TechnicianDocument"("status");

-- CreateIndex
CREATE INDEX "TechnicianOtpRequest_technicianId_idx" ON "TechnicianOtpRequest"("technicianId");

-- CreateIndex
CREATE UNIQUE INDEX "HomeVisitRequest_paymentId_key" ON "HomeVisitRequest"("paymentId");

-- CreateIndex
CREATE INDEX "HomeVisitRequest_status_urgency_idx" ON "HomeVisitRequest"("status", "urgency");

-- CreateIndex
CREATE INDEX "HomeVisitRequest_patientId_idx" ON "HomeVisitRequest"("patientId");

-- CreateIndex
CREATE INDEX "HomeVisitRequest_requestingOrgId_idx" ON "HomeVisitRequest"("requestingOrgId");

-- CreateIndex
CREATE INDEX "HomeVisitRequest_technicianId_idx" ON "HomeVisitRequest"("technicianId");

-- CreateIndex
CREATE INDEX "HomeVisitOffer_requestId_response_idx" ON "HomeVisitOffer"("requestId", "response");

-- CreateIndex
CREATE UNIQUE INDEX "HomeVisitOffer_requestId_technicianId_key" ON "HomeVisitOffer"("requestId", "technicianId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_referenceId_key" ON "Payment"("referenceId");

-- AddForeignKey
ALTER TABLE "TechnicianDocument" ADD CONSTRAINT "TechnicianDocument_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicianOtpRequest" ADD CONSTRAINT "TechnicianOtpRequest_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeVisitRequest" ADD CONSTRAINT "HomeVisitRequest_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeVisitRequest" ADD CONSTRAINT "HomeVisitRequest_requestingOrgId_fkey" FOREIGN KEY ("requestingOrgId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeVisitRequest" ADD CONSTRAINT "HomeVisitRequest_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeVisitRequest" ADD CONSTRAINT "HomeVisitRequest_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeVisitOffer" ADD CONSTRAINT "HomeVisitOffer_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "HomeVisitRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeVisitOffer" ADD CONSTRAINT "HomeVisitOffer_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
