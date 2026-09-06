import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';

/** The registry's own JWT signing key — never shared with any connecting
 *  facility. Global so it's registered exactly once and available anywhere
 *  a JwtService is injected. See ARCHITECTURE.md §2. */
@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('jwt.secret'),
      }),
    }),
  ],
  exports: [JwtModule],
})
export class RegistryJwtModule {}
