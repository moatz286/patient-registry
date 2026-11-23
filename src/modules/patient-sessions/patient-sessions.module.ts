import { Module } from '@nestjs/common';
import { PatientsModule } from '../patients/patients.module';
import { PatientSessionsController } from './patient-sessions.controller';
import { PatientSessionsService } from './patient-sessions.service';

@Module({
  imports: [PatientsModule],
  controllers: [PatientSessionsController],
  providers: [PatientSessionsService],
  exports: [PatientSessionsService],
})
export class PatientSessionsModule {}
