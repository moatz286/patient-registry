import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { OtpController } from './otp.controller';
import { OtpService } from './otp.service';
import { WhatsappWebhookController } from './webhooks/whatsapp-webhook.controller';
import { WhatsappWebhookService } from './webhooks/whatsapp-webhook.service';
import { OTP_SENDERS, type OtpSenders } from './senders/otp-sender.interface';
import { StubOtpSender } from './senders/stub-otp.sender';
import { WhatsappOtpSender } from './senders/whatsapp-otp.sender';
import { EmailOtpSender } from './senders/email-otp.sender';
import { EmailService } from '../common/email/email.service';
import { PatientsModule } from '../patients/patients.module';

@Module({
  imports: [PatientsModule, ConfigModule],
  controllers: [OtpController, WhatsappWebhookController],
  providers: [
    OtpService,
    WhatsappWebhookService,
    EmailService,
    WhatsappOtpSender,
    EmailOtpSender,
    StubOtpSender,
    {
      // One flag gates both real channels — see sudarad's own PatientAuthModule
      // for the identical convention (this service intentionally mirrors it).
      provide: OTP_SENDERS,
      useFactory: (
        config: ConfigService,
        whatsapp: WhatsappOtpSender,
        email: EmailOtpSender,
        stub: StubOtpSender,
      ): OtpSenders => {
        const real = config.get<string>('OTP_SENDER') === 'live';
        return {
          whatsapp: real ? whatsapp : stub,
          email: real ? email : stub,
        };
      },
      inject: [ConfigService, WhatsappOtpSender, EmailOtpSender, StubOtpSender],
    },
  ],
})
export class OtpModule {}
