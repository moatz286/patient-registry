import { Module } from '@nestjs/common';
import { OtpController } from './otp.controller';
import { OtpService } from './otp.service';
import { OTP_SENDER } from './senders/otp-sender.interface';
import { StubOtpSender } from './senders/stub-otp.sender';
import { PatientsModule } from '../patients/patients.module';

@Module({
  imports: [PatientsModule],
  controllers: [OtpController],
  providers: [OtpService, { provide: OTP_SENDER, useClass: StubOtpSender }],
})
export class OtpModule {}
