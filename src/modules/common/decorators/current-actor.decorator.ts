import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Actor, RequestWithActor } from '../actor/actor.types';

export const CurrentActor = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Actor | undefined => {
    const request = ctx.switchToHttp().getRequest<RequestWithActor>();
    return request.actor;
  },
);
