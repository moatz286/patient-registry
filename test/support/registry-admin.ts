import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../src/modules/prisma/prisma.service';

/** isRegistryAdmin is never settable via any API — tests create it directly, same as the seed script does in real deployments. */
export async function createRegistryAdminAndToken(
  app: INestApplication,
): Promise<{ token: string; staffUserId: string }> {
  const prisma = app.get(PrismaService);
  const jwtService = app.get(JwtService);

  const org = await prisma.organization.create({
    data: {
      name: `Test Registry Ops ${Date.now()}`,
      orgType: 'OTHER',
      status: 'ACTIVE',
      contactName: 'Ops',
      contactPhone: 'N/A',
      contactEmail: `ops-${Date.now()}@registry.internal`,
      proofOfLegitimacy: 'N/A',
    },
  });

  const staffUser = await prisma.staffUser.create({
    data: {
      organizationId: org.id,
      email: `admin-${Date.now()}-${Math.random()}@registry.internal`,
      roles: ['ADMIN'],
      isRegistryAdmin: true,
    },
  });

  const token = await jwtService.signAsync(
    { sub: staffUser.id, actorType: 'STAFF' },
    { expiresIn: '1h' },
  );
  return { token, staffUserId: staffUser.id };
}
