import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export interface LockoutOptions {
  maxAttempts: number;
  lockoutMinutes: number;
}

/** Keyed always by a hash, never by the raw value (national ID / phone /
 *  email) — see ARCHITECTURE.md §6.4. Independent of @nestjs/throttler's
 *  sliding window: this is a hard lockout after N failures, so a slow,
 *  distributed attempt sequence can't dodge the throttle window. */
@Injectable()
export class LockoutService {
  constructor(private readonly prisma: PrismaService) {}

  async assertNotLocked(key: string): Promise<void> {
    const record = await this.prisma.attemptLockout.findUnique({
      where: { key },
    });
    if (record?.lockedUntil && record.lockedUntil > new Date()) {
      throw new HttpException(
        'Too many attempts — try again later',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async recordFailure(key: string, options: LockoutOptions): Promise<void> {
    const existing = await this.prisma.attemptLockout.findUnique({
      where: { key },
    });
    const attempts = (existing?.attempts ?? 0) + 1;
    const lockedUntil =
      attempts >= options.maxAttempts
        ? new Date(Date.now() + options.lockoutMinutes * 60_000)
        : existing?.lockedUntil;

    await this.prisma.attemptLockout.upsert({
      where: { key },
      create: { key, attempts, lockedUntil },
      update: { attempts, lockedUntil },
    });
  }

  async reset(key: string): Promise<void> {
    await this.prisma.attemptLockout.deleteMany({ where: { key } });
  }
}
