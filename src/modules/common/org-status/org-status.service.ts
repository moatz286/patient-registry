import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

/** Single source of truth for "is this org allowed to do anything." Used by
 *  OrgStatusGuard (every already-authenticated request) AND by staff login,
 *  which happens before any token exists and so can't go through that guard.
 *  See ARCHITECTURE.md §5. */
@Injectable()
export class OrgStatusService {
  constructor(private readonly prisma: PrismaService) {}

  async assertActive(organizationId: string): Promise<void> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
    });
    if (!organization || organization.status !== 'ACTIVE') {
      throw new ForbiddenException('Organization is not active');
    }
  }
}
