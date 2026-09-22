import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpSender } from './otp-sender.interface';

/** Delivers the OTP over Africa's Talking SMS. Chosen over WhatsApp Business
 *  Cloud API because Sudan isn't in Meta's supported business-verification
 *  country list, which left WhatsApp stuck on a sandbox access token that
 *  expires every ~24h with no path to a permanent one (see the Sep 22 live
 *  test that hit this). Deliberately never logs the phone or the code —
 *  same convention as the other senders. */
@Injectable()
export class SmsOtpSender implements OtpSender {
  private readonly logger = new Logger(SmsOtpSender.name);
  private readonly apiUrl: string;
  private readonly apiKey?: string;
  private readonly username?: string;
  private readonly senderId?: string;
  private readonly configured: boolean;

  constructor(private config: ConfigService) {
    this.apiUrl =
      this.config.get('AFRICASTALKING_API_URL') ||
      process.env.AFRICASTALKING_API_URL ||
      'https://api.africastalking.com/version1/messaging';
    this.apiKey =
      this.config.get('AFRICASTALKING_API_KEY') ||
      process.env.AFRICASTALKING_API_KEY;
    this.username =
      this.config.get('AFRICASTALKING_USERNAME') ||
      process.env.AFRICASTALKING_USERNAME;
    this.senderId =
      this.config.get('AFRICASTALKING_SENDER_ID') ||
      process.env.AFRICASTALKING_SENDER_ID;
    this.configured = !!(this.apiKey && this.username);
  }

  async send(phone: string, code: string): Promise<void> {
    if (!this.configured) {
      this.logger.warn(
        'SMS not configured — OTP not delivered (see AFRICASTALKING_* env vars)',
      );
      return;
    }
    try {
      const body = new URLSearchParams({
        username: this.username!,
        to: phone,
        message: `Your verification code is ${code}. It expires in 5 minutes.`,
        ...(this.senderId ? { from: this.senderId } : {}),
      });
      const res = await fetch(this.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          apiKey: this.apiKey!,
        },
        body: body.toString(),
      });
      const data = await res.json().catch(() => null);
      const recipient = data?.SMSMessageData?.Recipients?.[0];
      // Africa's Talking returns HTTP 201 with a per-recipient status even
      // on a real delivery failure — the HTTP status alone doesn't tell you
      // whether the SMS actually went out, so check the recipient status too.
      if (!res.ok || !recipient || recipient.status !== 'Success') {
        this.logger.error(
          `SMS OTP send failed (${res.status}): ${JSON.stringify(
            recipient
              ? { status: recipient.status, statusCode: recipient.statusCode }
              : data,
          )}`,
        );
      }
    } catch (err) {
      this.logger.error(
        `SMS OTP send threw: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
