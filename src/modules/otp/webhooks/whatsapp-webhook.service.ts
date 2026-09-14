import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

/** Mirrors sudarad's own support.service.ts WhatsApp webhook checks —
 *  same handshake, same signature scheme, different (Meta) app per service.
 *  A missing secret fails closed (rejects), never "skip the check". */
@Injectable()
export class WhatsappWebhookService {
  private readonly logger = new Logger(WhatsappWebhookService.name);

  constructor(private readonly config: ConfigService) {}

  /** Meta calls this once, as a GET with hub.mode=subscribe and
   *  hub.verify_token, expecting the raw hub.challenge value echoed back
   *  when the token matches. */
  isValidVerifyToken(
    mode: string | undefined,
    token: string | undefined,
  ): boolean {
    const expected =
      this.config.get<string>('WHATSAPP_WEBHOOK_VERIFY_TOKEN') ||
      process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    if (!expected) {
      this.logger.warn(
        'WHATSAPP_WEBHOOK_VERIFY_TOKEN not configured — rejecting webhook verification',
      );
      return false;
    }
    return mode === 'subscribe' && token === expected;
  }

  isValidSignature(
    rawBody: Buffer | undefined,
    signatureHeader: string | undefined,
  ): boolean {
    const appSecret =
      this.config.get<string>('WHATSAPP_APP_SECRET') ||
      process.env.WHATSAPP_APP_SECRET;
    if (!appSecret) {
      this.logger.warn(
        'WHATSAPP_APP_SECRET not configured — rejecting inbound WhatsApp webhook payload',
      );
      return false;
    }
    if (!rawBody || !signatureHeader?.startsWith('sha256=')) return false;

    const expected = crypto
      .createHmac('sha256', appSecret)
      .update(rawBody)
      .digest('hex');
    const provided = signatureHeader.slice('sha256='.length);
    if (expected.length !== provided.length) return false;
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
  }

  // This OTP-only integration never sends anything worth replying to and
  // has nothing to update from a delivery-status event, unlike sudarad's
  // support-ticket webhook — this exists purely so the event is visible in
  // logs. Never logs the payload itself: it carries recipient phone numbers.
  logInboundEvent(): void {
    this.logger.log('WhatsApp webhook event received');
  }
}
