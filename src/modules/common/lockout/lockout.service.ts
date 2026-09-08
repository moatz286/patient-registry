import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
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

  // A plain findUnique-then-upsert here is a check-then-write race: two
  // concurrent failures for the same key can both read the same starting
  // count and each write "+1", undercounting attempts and letting an
  // attacker exceed maxAttempts. The increment itself must be atomic —
  // done here as a single INSERT ... ON CONFLICT DO UPDATE that increments
  // in the database, with lockedUntil applied as a second statement once
  // we know the post-increment count (setting it twice under a race is
  // harmless, since both writers agree on the same lockedUntil value).
  async recordFailure(key: string, options: LockoutOptions): Promise<void> {
    const rows = await this.prisma.$queryRaw<{ attempts: number }[]>(
      Prisma.sql`
        INSERT INTO "AttemptLockout" ("key", "attempts", "createdAt", "updatedAt")
        VALUES (${key}, 1, now(), now())
        ON CONFLICT ("key") DO UPDATE
          SET "attempts" = "AttemptLockout"."attempts" + 1, "updatedAt" = now()
        RETURNING "attempts"
      `,
    );
    const attempts = rows[0].attempts;

    if (attempts >= options.maxAttempts) {
      const lockedUntil = new Date(
        Date.now() + options.lockoutMinutes * 60_000,
      );
      await this.prisma.attemptLockout.update({
        where: { key },
        data: { lockedUntil },
      });
    }
  }

  async reset(key: string): Promise<void> {
    await this.prisma.attemptLockout.deleteMany({ where: { key } });
  }
}
