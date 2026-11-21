import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpSender } from './otp-sender.interface';

/** Delivers the OTP by SMS through BrqSMS (dash.brqsms.com, HTTP API).
 *  Replaces eSMS Africa and, before it, Africa's Talking (whose sandbox keys
 *  were rejected outright). Chosen over WhatsApp Business Cloud API because
 *  Sudan isn't in Meta's supported business-verification country list.
 *  Deliberately never logs the phone or the code — same convention as the
 *  other senders. */
@Injectable()
export class SmsOtpSender implements OtpSender {
  private readonly logger = new Logger(SmsOtpSender.name);
  private readonly apiUrl: string;
  private readonly token?: string;
  private readonly senderId: string;

  constructor(private config: ConfigService) {
    this.apiUrl = (
      this.config.get<string>('BRQSMS_API_URL') ||
      process.env.BRQSMS_API_URL ||
      'https://dash.brqsms.com/api/http'
    ).replace(/\/+$/, '');
    this.token =
      this.config.get<string>('BRQSMS_API_TOKEN') ||
      process.env.BRQSMS_API_TOKEN ||
      undefined;
    this.senderId =
      this.config.get<string>('BRQSMS_SENDER_ID') ||
      process.env.BRQSMS_SENDER_ID ||
      'Sudarad';
  }

  async send(phone: string, code: string): Promise<void> {
    if (!this.token) {
      this.logger.warn(
        'SMS not configured — OTP not delivered (BRQSMS_API_TOKEN unset)',
      );
      return;
    }
    try {
      const res = await fetch(`${this.apiUrl}/sms/send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          // The HTTP API takes the token in the body, not as a Bearer header.
          api_token: this.token,
          // International format, digits only — `phone` is already digits-only
          // per this codebase's convention (see RequestOtpDto).
          recipient: phone.replace(/^\+/, ''),
          sender_id: this.senderId,
          type: 'plain',
          message: `Your Sudarad verification code is ${code}. It expires in 5 minutes.`,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        status?: string;
        message?: string;
      } | null;
      if (!res.ok || body?.status === 'error') {
        // BrqSMS's error body is { status: 'error', message } and never
        // echoes the recipient or text, so it is safe to log.
        this.logger.error(
          `SMS OTP send failed (${res.status}): ${body?.message ?? 'no message'}`,
        );
      } else {
        this.logger.log(
          `SMS OTP accepted by BrqSMS (HTTP ${res.status}, status=${body?.status ?? 'n/a'})`,
        );
      }
    } catch (err) {
      this.logger.error(
        `SMS OTP send threw: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
