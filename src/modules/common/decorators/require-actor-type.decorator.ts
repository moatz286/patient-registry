import { SetMetadata } from '@nestjs/common';
import { Actor } from '../actor/actor.types';

export const REQUIRE_ACTOR_TYPE_KEY = 'requireActorType';
export const RequireActorType = (...types: Actor['type'][]) =>
  SetMetadata(REQUIRE_ACTOR_TYPE_KEY, types);
