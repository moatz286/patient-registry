import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpSender } from './otp-sender.interface';

/** Delivers the OTP over WhatsApp Business Cloud API. Deliberately never
 *  logs the phone or the code — see StubOtpSender's own comment for why. */
@Injectable()
export class WhatsappOtpSender implements OtpSender {
  private readonly logger = new Logger(WhatsappOtpSender.name);
  private readonly apiUrl?: string;
  private readonly phoneNumberId?: string;
  private readonly accessToken?: string;
  private readonly configured: boolean;

  constructor(private config: ConfigService) {
    this.apiUrl =
      this.config.get('WHATSAPP_API_URL') || process.env.WHATSAPP_API_URL;
    this.phoneNumberId =
      this.config.get('WHATSAPP_PHONE_NUMBER_ID') ||
      process.env.WHATSAPP_PHONE_NUMBER_ID;
    this.accessToken =
      this.config.get('WHATSAPP_ACCESS_TOKEN') ||
      process.env.WHATSAPP_ACCESS_TOKEN;
    this.configured = !!(this.apiUrl && this.phoneNumberId && this.accessToken);
  }

  async send(phone: string, code: string): Promise<void> {
    if (!this.configured) {
      this.logger.warn(
        'WhatsApp not configured — OTP not delivered (see WHATSAPP_* env vars)',
      );
      return;
    }
    try {
      const res = await fetch(`${this.apiUrl}/${this.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.accessToken}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone,
          type: 'text',
          text: {
            body: `Your verification code is ${code}. It expires in 5 minutes.`,
          },
        }),
      });
      // TEMPORARY: diagnosing a "200 but never delivered" report — logs the
      // full response body on any outcome so we can see Meta's actual error
      // detail (the sender otherwise deliberately never logs response
      // content). Revert after this test.
      const bodyText = await res.text();
      this.logger.warn(`WhatsApp OTP send response (${res.status}): ${bodyText}`);
      if (!res.ok) {
        this.logger.error(`WhatsApp OTP send failed (${res.status})`);
      }
    } catch (err) {
      this.logger.error(
        `WhatsApp OTP send threw: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
