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
import { SmsOtpSender } from './senders/sms-otp.sender';
import { EmailService } from '../common/email/email.service';
import { PatientsModule } from '../patients/patients.module';
import { PatientSessionsModule } from '../patient-sessions/patient-sessions.module';

@Module({
  imports: [PatientsModule, PatientSessionsModule, ConfigModule],
  controllers: [OtpController, WhatsappWebhookController],
  providers: [
    OtpService,
    WhatsappWebhookService,
    EmailService,
    WhatsappOtpSender,
    EmailOtpSender,
    SmsOtpSender,
    StubOtpSender,
    {
      // One flag gates all real channels — see sudarad's own PatientAuthModule
      // for the identical convention (this service intentionally mirrors it).
      provide: OTP_SENDERS,
      useFactory: (
        config: ConfigService,
        whatsapp: WhatsappOtpSender,
        email: EmailOtpSender,
        sms: SmsOtpSender,
        stub: StubOtpSender,
      ): OtpSenders => {
        const real = config.get<string>('OTP_SENDER') === 'live';
        return {
          whatsapp: real ? whatsapp : stub,
          email: real ? email : stub,
          sms: real ? sms : stub,
        };
      },
      inject: [
        ConfigService,
        WhatsappOtpSender,
        EmailOtpSender,
        SmsOtpSender,
        StubOtpSender,
      ],
    },
  ],
  // OTP_SENDERS exported so other actor types' auth flows (e.g.
  // TechniciansModule's phone-login OTP) can reuse the same
  // real-vs-stub channel selection instead of duplicating it.
  exports: [OTP_SENDERS],
})
export class OtpModule {}
