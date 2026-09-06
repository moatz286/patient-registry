import { Injectable, Logger } from '@nestjs/common';
import { OtpSender } from './otp-sender.interface';

/** Placeholder — a real deployment wires an SMS/WhatsApp provider here.
 *  Deliberately never logs the phone or the code. */
@Injectable()
export class StubOtpSender implements OtpSender {
  private readonly logger = new Logger(StubOtpSender.name);

  send(): Promise<void> {
    this.logger.log(
      'OTP send requested (stub sender — no real delivery configured)',
    );
    return Promise.resolve();
  }
}
