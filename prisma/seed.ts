import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';

// Seeds the registry's own internal operations org + its first registry
// admin. isRegistryAdmin is never settable via any API endpoint — this
// script (or an equivalent one-off DB operation) is the only way it's ever
// set. Safe to re-run: if the admin already exists, resets its password to
// SEED_REGISTRY_ADMIN_PASSWORD rather than no-op'ing — otherwise a lost
// password could never be rotated without direct DB access.
async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

  const adminEmail = process.env.SEED_REGISTRY_ADMIN_EMAIL ?? 'admin@registry.internal';
  const adminPassword = process.env.SEED_REGISTRY_ADMIN_PASSWORD ?? 'change-me-immediately';
  const passwordHash = await argon2.hash(adminPassword);

  const existing = await prisma.staffUser.findUnique({ where: { email: adminEmail } });
  if (existing) {
    await prisma.staffUser.update({
      where: { id: existing.id },
      data: { passwordHash, isRegistryAdmin: true, isActive: true },
    });
    console.log(`Registry admin ${adminEmail} already existed — password reset.`);
    await prisma.$disconnect();
    return;
  }

  const org = await prisma.organization.create({
    data: {
      name: 'Registry Internal Operations',
      orgType: 'OTHER',
      status: 'ACTIVE',
      contactName: 'Registry Operations',
      contactPhone: 'N/A',
      contactEmail: adminEmail,
      proofOfLegitimacy: 'N/A — internal registry operator',
    },
  });

  await prisma.staffUser.create({
    data: {
      organizationId: org.id,
      email: adminEmail,
      passwordHash,
      roles: ['ADMIN'],
      isRegistryAdmin: true,
    },
  });

  console.log(`Seeded registry admin ${adminEmail} in org ${org.id}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
