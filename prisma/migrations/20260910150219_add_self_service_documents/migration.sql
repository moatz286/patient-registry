-- AlterTable
ALTER TABLE "IdentityDocument" ADD COLUMN     "proposedAvatarStoragePath" TEXT,
ADD COLUMN     "proposedDob" DATE,
ADD COLUMN     "proposedName" TEXT,
ADD COLUMN     "proposedSex" "Sex",
ALTER COLUMN "uploadedByOrgId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "avatarStoragePath" TEXT;
