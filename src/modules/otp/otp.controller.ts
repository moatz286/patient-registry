import { Body, Controller, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { OtpService } from './otp.service';
import { RequestOtpDto } from './dto/request-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { RequestRegistrationOtpDto } from './dto/request-registration-otp.dto';
import { Public } from '../common/decorators/public.decorator';

@Controller('otp')
export class OtpController {
  constructor(private readonly otpService: OtpService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('request')
  request(@Body() dto: RequestOtpDto) {
    return this.otpService.requestOtp(
      dto.nationalId,
      dto.channel,
      dto.email,
      dto.whatsappNumber,
    );
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('verify')
  verify(@Body() dto: VerifyOtpDto) {
    return this.otpService.verifyOtp(dto.nationalId, dto.code);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register/request')
  requestRegistration(@Body() dto: RequestRegistrationOtpDto) {
    return this.otpService.requestRegistrationOtp(dto);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('register/verify')
  verifyRegistration(@Body() dto: VerifyOtpDto) {
    return this.otpService.verifyRegistrationOtp(dto.nationalId, dto.code);
  }
}
