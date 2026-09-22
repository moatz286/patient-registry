import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpSender } from './otp-sender.interface';

/** Delivers the OTP over eSMS Africa. Replaces an earlier attempt at
 *  Africa's Talking, whose sandbox API keys were rejected outright by
 *  their own servers ("supplied authentication is invalid") and never got
 *  past that — see the Sep 22 live test. Chosen over WhatsApp Business
 *  Cloud API because Sudan isn't in Meta's supported business-verification
 *  country list, which left WhatsApp stuck on a sandbox access token that
 *  expires every ~24h with no path to a permanent one. Deliberately never
 *  logs the phone or the code — same convention as the other senders. */
@Injectable()
export class SmsOtpSender implements OtpSender {
  private readonly logger = new Logger(SmsOtpSender.name);
  private readonly apiUrl: string;
  private readonly apiKey?: string;
  private readonly senderId?: string;
  private readonly configured: boolean;

  constructor(private config: ConfigService) {
    this.apiUrl =
      this.config.get('ESMS_API_URL') ||
      process.env.ESMS_API_URL ||
      'https://sms.esmsafrica.io';
    this.apiKey =
      this.config.get('ESMS_API_KEY') || process.env.ESMS_API_KEY;
    this.senderId =
      this.config.get('ESMS_SENDER_ID') || process.env.ESMS_SENDER_ID;
    this.configured = !!this.apiKey;
  }

  async send(phone: string, code: string): Promise<void> {
    if (!this.configured) {
      this.logger.warn(
        'SMS not configured — OTP not delivered (see ESMS_* env vars)',
      );
      return;
    }
    try {
      // eSMS Africa expects E.164 (a leading "+") — `phone` here is
      // digits-only per this codebase's own convention (see
      // RequestOtpDto), so add the "+" back rather than assume it's there.
      const to = phone.startsWith('+') ? phone : `+${phone}`;
      const res = await fetch(`${this.apiUrl}/api/messages/send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          to,
          text: `Your verification code is ${code}. It expires in 5 minutes.`,
          ...(this.senderId ? { from: this.senderId } : {}),
        }),
      });
      if (!res.ok) {
        // eSMS Africa's error body is a structured { error: { code,
        // message, request_id } } — never echoes the recipient or message
        // text, so safe to log in full unlike WhatsApp's raw body.
        const body = await res.json().catch(() => null);
        this.logger.error(
          `SMS OTP send failed (${res.status}): ${JSON.stringify(body?.error ?? body)}`,
        );
      }
    } catch (err) {
      this.logger.error(
        `SMS OTP send threw: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
