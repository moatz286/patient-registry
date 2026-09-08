import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthorizationGuard } from './authorization.guard';
import { Actor, RequestWithActor } from '../actor/actor.types';

function makeContext(
  metadata: Record<string, unknown>,
  actor: Actor | undefined,
): ExecutionContext {
  const reflectorData = metadata;
  return {
    getHandler: () => ({ __metadata: reflectorData }) as unknown,
    getClass: () => ({}) as unknown,
    switchToHttp: () => ({
      getRequest: (): RequestWithActor => ({ actor }),
    }),
  } as unknown as ExecutionContext;
}

function makeReflector(metadata: Record<string, unknown>): Reflector {
  return {
    getAllAndOverride: (key: string) => metadata[key],
  } as unknown as Reflector;
}

describe('AuthorizationGuard', () => {
  const staffActor: Actor = {
    type: 'STAFF_USER',
    staffUserId: 's1',
    organizationId: 'org1',
    roles: [],
    isRegistryAdmin: false,
  };
  const credentialActor: Actor = {
    type: 'SERVICE_CREDENTIAL',
    credentialId: 'c1',
    organizationId: 'org1',
    scope: ['PATIENT_LOOKUP'],
  };

  it('allows any authenticated actor through when no metadata is set at all', () => {
    const guard = new AuthorizationGuard(makeReflector({}));
    expect(guard.canActivate(makeContext({}, staffActor))).toBe(true);
  });

  it('enforces @RequireScope against a SERVICE_CREDENTIAL actor', () => {
    const guard = new AuthorizationGuard(
      makeReflector({ requireScope: ['PATIENT_REGISTER'] }),
    );
    expect(() => guard.canActivate(makeContext({}, credentialActor))).toThrow(
      ForbiddenException,
    );
  });

  it('passes @RequireScope for a SERVICE_CREDENTIAL actor holding the scope', () => {
    const guard = new AuthorizationGuard(
      makeReflector({ requireScope: ['PATIENT_LOOKUP'] }),
    );
    expect(guard.canActivate(makeContext({}, credentialActor))).toBe(true);
  });

  // This is the documented foot-gun on RequireScope (see
  // require-scope.decorator.ts): scope is a SERVICE_CREDENTIAL-only
  // concept, so a route that also allows STAFF_USER through
  // @RequireActorType (or omits @RequireActorType, allowing every actor
  // type) gets NO scope enforcement at all for that STAFF_USER caller.
  // This test exists so that if this behavior is ever tightened or
  // changed, it happens as a deliberate, reviewed edit to this guard —
  // not as a silent regression.
  it('does not scope-check a STAFF_USER actor even when @RequireScope is present', () => {
    const guard = new AuthorizationGuard(
      makeReflector({ requireScope: ['PATIENT_REGISTER'] }),
    );
    expect(guard.canActivate(makeContext({}, staffActor))).toBe(true);
  });

  it('rejects when @RequireActorType excludes the caller', () => {
    const guard = new AuthorizationGuard(
      makeReflector({ requireActorType: ['SERVICE_CREDENTIAL'] }),
    );
    expect(() => guard.canActivate(makeContext({}, staffActor))).toThrow(
      ForbiddenException,
    );
  });

  it('rejects @RegistryAdminOnly for a non-admin staff user', () => {
    const guard = new AuthorizationGuard(
      makeReflector({ registryAdminOnly: true }),
    );
    expect(() => guard.canActivate(makeContext({}, staffActor))).toThrow(
      ForbiddenException,
    );
  });

  it('rejects when no actor was resolved on the request at all', () => {
    const guard = new AuthorizationGuard(
      makeReflector({ requireActorType: ['STAFF_USER'] }),
    );
    expect(() => guard.canActivate(makeContext({}, undefined))).toThrow(
      ForbiddenException,
    );
  });
});
