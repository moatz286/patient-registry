import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Patient } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { EnvelopeEncryptionService } from '../common/crypto/envelope-encryption.service';
import { sha256Hex } from '../common/crypto/hash.util';
import { normalizeNationalId } from '../common/crypto/national-id.util';
import { isFuzzyNameMatch } from '../common/matching/levenshtein.util';
import { Actor } from '../common/actor/actor.types';
import { CreatePatientDto } from './dto/create-patient.dto';
import { EnvelopeCiphertext } from '../common/crypto/encryption.types';

@Injectable()
export class PatientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly encryption: EnvelopeEncryptionService,
  ) {}

  async register(dto: CreatePatientDto, actor: Actor) {
    const nationalId = normalizeNationalId(dto.nationalId);
    const nationalIdHash = sha256Hex(nationalId);
    const existing = await this.prisma.patient.findUnique({
      where: { nationalIdHash },
    });
    if (existing) {
      throw new ConflictException({
        message: 'Patient already registered',
        existingPatientId: existing.id,
      });
    }

    const [nationalIdEncrypted, phoneEncrypted] = await Promise.all([
      this.encryption.encrypt(nationalId),
      this.encryption.encrypt(dto.phone),
    ]);

    const patient = await this.prisma.patient.create({
      data: {
        nationalIdHash,
        nationalIdEncrypted,
        idType: dto.idType,
        guardianRelationship: dto.guardianRelationship,
        name: dto.name,
        dob: new Date(dto.dob),
        sex: dto.sex,
        phoneHash: sha256Hex(dto.phone),
        phoneEncrypted,
      },
    });

    await this.flagFuzzyDuplicates(patient);

    await this.auditLog.record({
      actorType:
        actor.type === 'STAFF_USER' ? 'STAFF_USER' : 'SERVICE_CREDENTIAL',
      actorId:
        actor.type === 'STAFF_USER'
          ? actor.staffUserId
          : actor.type === 'SERVICE_CREDENTIAL'
            ? actor.credentialId
            : undefined,
      organizationId:
        actor.type !== 'PATIENT' ? actor.organizationId : undefined,
      action: 'PATIENT_REGISTERED',
      outcome: 'ALLOW',
      targetPatientId: patient.id,
    });

    return this.toMaskedView(patient);
  }

  async lookupByNationalId(rawNationalId: string, actor: Actor) {
    const nationalIdHash = sha256Hex(normalizeNationalId(rawNationalId));
    const patient = await this.prisma.patient.findUnique({
      where: { nationalIdHash },
    });

    await this.auditLog.record({
      actorType: 'SERVICE_CREDENTIAL',
      actorId:
        actor.type === 'SERVICE_CREDENTIAL' ? actor.credentialId : undefined,
      organizationId:
        actor.type !== 'PATIENT' ? actor.organizationId : undefined,
      action: 'PATIENT_LOOKUP',
      outcome: patient ? 'ALLOW' : 'DENY',
      targetPatientId: patient?.id,
    });

    if (!patient) throw new NotFoundException('No matching patient');
    return this.toMaskedView(await this.resolveLive(patient));
  }

  async getById(id: string, wantFull: boolean, actor: Actor) {
    const patient = await this.requirePatient(id);
    const live = await this.resolveLive(patient);

    const canSeeFull =
      (actor.type === 'SERVICE_CREDENTIAL' &&
        actor.scope.includes('PATIENT_READ_FULL')) ||
      (actor.type === 'STAFF_USER' &&
        (actor.roles.includes('ADMIN') ||
          actor.roles.includes('CONSENT_MANAGER')));

    if (wantFull && !canSeeFull) {
      throw new ForbiddenException(
        'Elevated internal scope required for full patient detail',
      );
    }

    await this.auditLog.record({
      actorType:
        actor.type === 'STAFF_USER' ? 'STAFF_USER' : 'SERVICE_CREDENTIAL',
      actorId:
        actor.type === 'STAFF_USER'
          ? actor.staffUserId
          : actor.type === 'SERVICE_CREDENTIAL'
            ? actor.credentialId
            : undefined,
      organizationId:
        actor.type !== 'PATIENT' ? actor.organizationId : undefined,
      action: wantFull ? 'PATIENT_READ_FULL' : 'PATIENT_READ_MASKED',
      outcome: 'ALLOW',
      targetPatientId: live.id,
    });

    return wantFull ? this.toFullView(live) : this.toMaskedView(live);
  }

  async merge(loserId: string, survivorId: string, admin: Actor) {
    if (loserId === survivorId)
      throw new ConflictException('Cannot merge a patient into itself');
    const loser = await this.requirePatient(loserId);
    const survivor = await this.requirePatient(survivorId);
    if (survivor.mergedIntoId)
      throw new ConflictException(
        'Target patient has itself been merged elsewhere',
      );

    const updated = await this.prisma.patient.update({
      where: { id: loser.id },
      data: { mergedIntoId: survivor.id },
    });

    await this.auditLog.record({
      actorType: admin.type === 'STAFF_USER' ? 'STAFF_USER' : 'SYSTEM',
      actorId: admin.type === 'STAFF_USER' ? admin.staffUserId : undefined,
      action: 'PATIENT_MERGED',
      outcome: 'ALLOW',
      targetPatientId: loser.id,
      metadata: { survivorId: survivor.id },
    });

    return { mergedId: updated.id, survivorId: survivor.id };
  }

  /** Internal-only lookup for the OTP flow — not exposed over HTTP, no auth/audit attribution here (the OTP service does its own). */
  async findLiveByNationalId(rawNationalId: string): Promise<Patient | null> {
    const patient = await this.prisma.patient.findUnique({
      where: { nationalIdHash: sha256Hex(normalizeNationalId(rawNationalId)) },
    });
    return patient ? this.resolveLive(patient) : null;
  }

  async decryptPhone(patient: Patient): Promise<string> {
    return this.encryption.decrypt(
      patient.phoneEncrypted as unknown as EnvelopeCiphertext,
    );
  }

  /** Follows the mergedIntoId chain to the live record — every read path must go through this. */
  async resolveLive(patient: Patient): Promise<Patient> {
    let current = patient;
    while (current.mergedIntoId) {
      const next = await this.prisma.patient.findUnique({
        where: { id: current.mergedIntoId },
      });
      if (!next) break;
      current = next;
    }
    return current;
  }

  private async requirePatient(id: string): Promise<Patient> {
    const patient = await this.prisma.patient.findUnique({ where: { id } });
    if (!patient) throw new NotFoundException('Patient not found');
    return patient;
  }

  private async flagFuzzyDuplicates(patient: Patient): Promise<void> {
    const candidates = await this.prisma.patient.findMany({
      where: { dob: patient.dob, id: { not: patient.id }, mergedIntoId: null },
    });
    for (const candidate of candidates) {
      if (isFuzzyNameMatch(candidate.name, patient.name)) {
        await this.prisma.duplicateCandidate.create({
          data: {
            patientAId: patient.id,
            patientBId: candidate.id,
            matchReason: 'NAME_DOB_FUZZY_MATCH',
          },
        });
      }
    }
  }

  private toMaskedView(patient: Patient) {
    return {
      id: patient.id,
      idType: patient.idType,
      guardianRelationship: patient.guardianRelationship,
      name: patient.name,
      dob: patient.dob,
      sex: patient.sex,
      phoneVerifiedAt: patient.phoneVerifiedAt,
      createdAt: patient.createdAt,
      mergedIntoId: patient.mergedIntoId,
    };
  }

  private async toFullView(patient: Patient) {
    const [nationalId, phone] = await Promise.all([
      this.encryption.decrypt(
        patient.nationalIdEncrypted as unknown as EnvelopeCiphertext,
      ),
      this.encryption.decrypt(
        patient.phoneEncrypted as unknown as EnvelopeCiphertext,
      ),
    ]);
    return { ...this.toMaskedView(patient), nationalId, phone };
  }
}
