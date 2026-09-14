import {
  Controller,
  Get,
  Post,
  Query,
  Headers,
  Req,
  Res,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { WhatsappWebhookService } from './whatsapp-webhook.service';

@Controller('otp/webhooks/whatsapp')
export class WhatsappWebhookController {
  constructor(private readonly webhookService: WhatsappWebhookService) {}

  // Public route, called once by Meta when you click "Verify and save" on
  // the app's Webhooks config screen. Responds with the raw hub.challenge
  // value — not JSON — so this bypasses the usual response envelope via
  // @Res(). See sudarad's identical support.controller.ts handshake.
  @Public()
  @Get()
  verify(
    @Query('hub.mode') mode: string | undefined,
    @Query('hub.verify_token') token: string | undefined,
    @Query('hub.challenge') challenge: string | undefined,
    @Res() res: Response,
  ) {
    if (this.webhookService.isValidVerifyToken(mode, token)) {
      return res.status(HttpStatus.OK).send(challenge ?? '');
    }
    return res.status(HttpStatus.FORBIDDEN).send('Verification failed');
  }

  // Public route, authenticated via Meta's X-Hub-Signature-256 payload
  // signature rather than a bearer token. Acknowledged immediately —
  // Meta expects a fast 200 and disables the webhook after enough
  // slow/failed deliveries.
  @Public()
  @Post()
  handle(
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Req() req: RawBodyRequest<Request>,
  ) {
    if (!this.webhookService.isValidSignature(req.rawBody, signature)) {
      throw new UnauthorizedException('Invalid WhatsApp webhook signature');
    }
    this.webhookService.logInboundEvent();
    return { received: true };
  }
}
