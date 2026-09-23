/*
  Warnings:

  - Made the column `email` on table `Technician` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterTable
ALTER TABLE "Technician" ALTER COLUMN "email" SET NOT NULL;

-- AlterTable
ALTER TABLE "TechnicianOtpRequest" ALTER COLUMN "channel" SET DEFAULT 'email';
