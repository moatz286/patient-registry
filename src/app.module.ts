import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import configuration from './modules/config/configuration';
import { PrismaModule } from './modules/prisma/prisma.module';
import { HealthModule } from './modules/health/health.module';
import { AuditModule } from './modules/audit/audit.module';
import { CryptoModule } from './modules/common/crypto/crypto.module';
import { StorageModule } from './modules/common/storage/storage.module';
import { OrgStatusModule } from './modules/common/org-status/org-status.module';
import { LockoutModule } from './modules/common/lockout/lockout.module';
import { RegistryJwtModule } from './modules/common/jwt/registry-jwt.module';
import { GuardsModule } from './modules/common/guards/guards.module';
import { OrgsModule } from './modules/orgs/orgs.module';
import { AuthModule } from './modules/auth/auth.module';
import { PatientsModule } from './modules/patients/patients.module';
import { ConsentModule } from './modules/consent/consent.module';
import { OtpModule } from './modules/otp/otp.module';
import { DuplicatesModule } from './modules/duplicates/duplicates.module';
import { IdentityDocumentsModule } from './modules/identity-documents/identity-documents.module';
import { TechniciansModule } from './modules/technicians/technicians.module';
import { TechnicianDocumentsModule } from './modules/technician-documents/technician-documents.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { HomeVisitsModule } from './modules/home-visits/home-visits.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    AuditModule,
    CryptoModule,
    StorageModule,
    OrgStatusModule,
    LockoutModule,
    RegistryJwtModule,
    GuardsModule,
    HealthModule,
    OrgsModule,
    AuthModule,
    PatientsModule,
    ConsentModule,
    OtpModule,
    DuplicatesModule,
    IdentityDocumentsModule,
    TechniciansModule,
    TechnicianDocumentsModule,
    NotificationsModule,
    HomeVisitsModule,
  ],
})
export class AppModule {}
