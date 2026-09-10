import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

/** SMTP sending — currently just OTP delivery for patients who chose the
 *  email channel. Mirrors sudarad's own EmailService (same env vars), kept
 *  as a separate implementation since this is a standalone deployment with
 *  no shared code path to the main sudarad repo. */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private transporter: nodemailer.Transporter;

  constructor(private config: ConfigService) {
    const host = this.config.get<string>('SMTP_HOST') || process.env.SMTP_HOST;
    const port = parseInt(
      this.config.get<string>('SMTP_PORT') || process.env.SMTP_PORT || '587',
    );
    const user = this.config.get<string>('SMTP_USER') || process.env.SMTP_USER;
    const pass =
      this.config.get<string>('SMTP_PASSWORD') || process.env.SMTP_PASSWORD;

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 8000,
      auth: { user, pass },
    });

    if (host) {
      this.transporter
        .verify()
        .then(() => this.logger.log('SMTP connection verified successfully'))
        .catch((err: Error) =>
          this.logger.error(`SMTP connection failed: ${err.message}`),
        );
    } else {
      this.logger.warn('SMTP not configured — email OTP will fail to send');
    }
  }

  async sendOtpCode(
    to: string,
    code: string,
    expiryMinutes: number,
  ): Promise<void> {
    const from =
      this.config.get<string>('EMAIL_FROM') ||
      process.env.EMAIL_FROM ||
      'noreply@sudarad.io';
    await this.transporter.sendMail({
      from,
      to,
      subject: `${code} is your Sudarad verification code`,
      html: `
        <div style="font-family:sans-serif;max-width:480px;margin:auto">
          <h2>Verification Code</h2>
          <p>Use the code below to continue signing in. It expires in <strong>${expiryMinutes} minutes</strong>.</p>
          <p style="font-size:32px;font-weight:700;letter-spacing:4px;text-align:center;padding:16px;background:#f3f4f6;border-radius:8px">${code}</p>
          <p style="margin-top:24px;color:#6b7280;font-size:13px">
            If you did not request this, you can safely ignore this email.
          </p>
        </div>
      `,
    });
    this.logger.log('OTP email sent');
  }
}
