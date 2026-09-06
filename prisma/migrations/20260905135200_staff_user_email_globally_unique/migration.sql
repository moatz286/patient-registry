-- Login is by email alone, so email must be unique registry-wide, not just
-- per-org (two different orgs sharing a StaffUser email would otherwise make
-- login ambiguous).
DROP INDEX IF EXISTS "StaffUser_organizationId_email_key";
CREATE UNIQUE INDEX "StaffUser_email_key" ON "StaffUser"("email");
