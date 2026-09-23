import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLogService } from '../../audit/audit-log.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { Actor, RequestWithActor } from '../actor/actor.types';

interface RegistryJwtPayload {
  sub: string;
  actorType: 'STAFF' | 'PATIENT' | 'TECHNICIAN';
}

/** Determines the caller's identity from the Authorization header — Basic
 *  for a ServiceCredential (client_id:secret), Bearer for a registry-issued
 *  JWT (staff or patient). This is the ONLY place either scheme is verified;
 *  every other guard/handler reads the already-resolved `request.actor`.
 *  See ARCHITECTURE.md §2. */
@Injectable()
export class ActorAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context
      .switchToHttp()
      .getRequest<RequestWithActor & { headers: Record<string, string> }>();
    const header = request.headers['authorization'];
    if (!header) throw new UnauthorizedException('Authentication required');

    if (header.startsWith('Basic ')) {
      request.actor = await this.authenticateServiceCredential(
        header.slice('Basic '.length),
      );
      return true;
    }

    if (header.startsWith('Bearer ')) {
      request.actor = await this.authenticateBearerToken(
        header.slice('Bearer '.length),
      );
      return true;
    }

    throw new UnauthorizedException('Unrecognized authentication scheme');
  }

  private async authenticateServiceCredential(
    base64Credentials: string,
  ): Promise<Actor> {
    const decoded = Buffer.from(base64Credentials, 'base64').toString('utf8');
    const separatorIndex = decoded.indexOf(':');
    if (separatorIndex === -1)
      throw new UnauthorizedException('Malformed credentials');
    const clientId = decoded.slice(0, separatorIndex);
    const secret = decoded.slice(separatorIndex + 1);

    const credential = await this.prisma.serviceCredential.findUnique({
      where: { clientId },
    });
    if (!credential || credential.revokedAt) {
      throw new UnauthorizedException('Invalid service credential');
    }

    const secretValid = await argon2.verify(
      credential.clientSecretHash,
      secret,
    );
    if (!secretValid) {
      await this.auditLog.record({
        actorType: 'SERVICE_CREDENTIAL',
        actorId: credential.id,
        organizationId: credential.organizationId,
        action: 'SERVICE_CREDENTIAL_AUTH',
        outcome: 'DENY',
        metadata: { reason: 'INVALID_SECRET' },
      });
      throw new UnauthorizedException('Invalid service credential');
    }

    await this.prisma.serviceCredential.update({
      where: { id: credential.id },
      data: { lastUsedAt: new Date() },
    });

    return {
      type: 'SERVICE_CREDENTIAL',
      credentialId: credential.id,
      organizationId: credential.organizationId,
      scope: credential.scope,
    };
  }

  private async authenticateBearerToken(token: string): Promise<Actor> {
    let payload: RegistryJwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<RegistryJwtPayload>(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    if (payload.actorType === 'PATIENT') {
      return { type: 'PATIENT', patientId: payload.sub };
    }

    if (payload.actorType === 'TECHNICIAN') {
      return { type: 'TECHNICIAN', technicianId: payload.sub };
    }

    const staffUser = await this.prisma.staffUser.findUnique({
      where: { id: payload.sub },
    });
    if (!staffUser || !staffUser.isActive) {
      throw new UnauthorizedException(
        'Account is deactivated or no longer exists',
      );
    }

    return {
      type: 'STAFF_USER',
      staffUserId: staffUser.id,
      organizationId: staffUser.organizationId,
      roles: staffUser.roles,
      isRegistryAdmin: staffUser.isRegistryAdmin,
    };
  }
}
