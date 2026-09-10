import { Injectable, Logger } from '@nestjs/common';
import { EmailService } from '../../common/email/email.service';
import { OtpSender } from './otp-sender.interface';
import { OTP_EXPIRY_MINUTES } from '../otp.constants';

/** Delivers the OTP by email, for a patient who chose that channel over
 *  WhatsApp — e.g. temporarily unreachable by phone. */
@Injectable()
export class EmailOtpSender implements OtpSender {
  private readonly logger = new Logger(EmailOtpSender.name);

  constructor(private emailService: EmailService) {}

  async send(email: string, code: string): Promise<void> {
    try {
      await this.emailService.sendOtpCode(email, code, OTP_EXPIRY_MINUTES);
    } catch (err) {
      this.logger.error(
        `Email OTP send failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
