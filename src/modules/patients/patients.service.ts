import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Patient, Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { EnvelopeEncryptionService } from '../common/crypto/envelope-encryption.service';
import { sha256Hex } from '../common/crypto/hash.util';
import { normalizeNationalId } from '../common/crypto/national-id.util';
import { maskNationalId } from '../common/crypto/mask-national-id.util';
import { isFuzzyNameMatch } from '../common/matching/levenshtein.util';
import { Actor } from '../common/actor/actor.types';
import { CreatePatientDto } from './dto/create-patient.dto';
import { EnvelopeCiphertext } from '../common/crypto/encryption.types';
import { ConsentVerificationService } from '../consent/consent-verification.service';
import { ConsentService } from '../consent/consent.service';
import { QR_CODE_BYTES, QR_TOKEN_TTL_SECONDS } from './qr-token.constants';

@Injectable()
export class PatientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly encryption: EnvelopeEncryptionService,
    private readonly consentVerification: ConsentVerificationService,
    private readonly consentService: ConsentService,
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

    let patient: Patient;
    try {
      patient = await this.prisma.patient.create({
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
    } catch (err) {
      // Two concurrent registrations for the same national ID can both pass
      // the check above before either commits — the unique constraint is
      // the real guard; translate its violation to the same 409 shape
      // rather than letting a raw Prisma error surface as a 500.
      if (isUniqueConstraintViolation(err, 'nationalIdHash')) {
        const race = await this.prisma.patient.findUnique({
          where: { nationalIdHash },
        });
        throw new ConflictException({
          message: 'Patient already registered',
          existingPatientId: race?.id,
        });
      }
      throw err;
    }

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
        actor.type !== 'PATIENT' && actor.type !== 'TECHNICIAN'
          ? actor.organizationId
          : undefined,
      action: 'PATIENT_REGISTERED',
      outcome: 'ALLOW',
      targetPatientId: patient.id,
    });

    return this.toMaskedView(patient);
  }

  /** Creates a patient from the app's own self-registration flow — called
   *  only after PatientRegistrationOtp verification has already proven
   *  ownership of `dto.phone`, so phoneVerifiedAt is set immediately
   *  (unlike register(), used by facility staff who haven't proven that).
   *  No Actor: there's no staff/service-credential caller here, and the
   *  patient obviously can't audit-log against a patientId that doesn't
   *  exist until this call returns it — logged with the new patient's own
   *  id once created. */
  async selfRegister(dto: CreatePatientDto): Promise<Patient> {
    const nationalId = normalizeNationalId(dto.nationalId);
    const nationalIdHash = sha256Hex(nationalId);

    const [nationalIdEncrypted, phoneEncrypted] = await Promise.all([
      this.encryption.encrypt(nationalId),
      this.encryption.encrypt(dto.phone),
    ]);

    let patient: Patient;
    try {
      patient = await this.prisma.patient.create({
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
          phoneVerifiedAt: new Date(),
        },
      });
    } catch (err) {
      // Same race as register() — the OTP request already checked no patient
      // existed, but a facility could have registered this national ID in
      // the meantime, between that check and this verify.
      if (isUniqueConstraintViolation(err, 'nationalIdHash')) {
        throw new ConflictException({
          message:
            'This national ID was registered elsewhere in the meantime — please log in instead',
        });
      }
      throw err;
    }

    await this.flagFuzzyDuplicates(patient);

    await this.auditLog.record({
      actorType: 'PATIENT',
      actorId: patient.id,
      action: 'PATIENT_REGISTERED',
      outcome: 'ALLOW',
      targetPatientId: patient.id,
    });

    return patient;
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
        actor.type !== 'PATIENT' && actor.type !== 'TECHNICIAN'
          ? actor.organizationId
          : undefined,
      action: 'PATIENT_LOOKUP',
      outcome: patient ? 'ALLOW' : 'DENY',
      targetPatientId: patient?.id,
    });

    if (!patient) throw new NotFoundException('No matching patient');
    return this.toMaskedView(await this.resolveLive(patient));
  }

  // Answers "does this phone match the phone-of-record for this national
  // ID" as MATCH/MISMATCH/UNKNOWN — never the phone itself, consistent with
  // toMaskedView() never exposing phone. Lets a caller (Sudarad) catch
  // national-ID squatting: a registrant typing someone else's national ID
  // with their OWN phone gets MISMATCH, not a silent account creation.
  // UNKNOWN (no patient on file, or a phone the registry never verified via
  // its own OTP) is not a denial — a phone that was never itself verified
  // isn't a trustworthy thing to compare against, so this can't do better
  // than the caller's own trust-on-first-use for that case.
  async verifyPhone(
    rawNationalId: string,
    candidatePhone: string,
    actor: Actor,
  ): Promise<{ result: 'MATCH' | 'MISMATCH' | 'UNKNOWN' }> {
    const nationalIdHash = sha256Hex(normalizeNationalId(rawNationalId));
    const patient = await this.prisma.patient.findUnique({
      where: { nationalIdHash },
    });

    let result: 'MATCH' | 'MISMATCH' | 'UNKNOWN' = 'UNKNOWN';
    let live: Patient | null = null;
    if (patient) {
      live = await this.resolveLive(patient);
      if (live.phoneVerifiedAt) {
        result =
          sha256Hex(candidatePhone) === live.phoneHash ? 'MATCH' : 'MISMATCH';
      }
    }

    await this.auditLog.record({
      actorType: 'SERVICE_CREDENTIAL',
      actorId:
        actor.type === 'SERVICE_CREDENTIAL' ? actor.credentialId : undefined,
      organizationId:
        actor.type !== 'PATIENT' && actor.type !== 'TECHNICIAN'
          ? actor.organizationId
          : undefined,
      action: 'PATIENT_PHONE_VERIFY',
      outcome: result === 'MISMATCH' ? 'DENY' : 'ALLOW',
      targetPatientId: live?.id,
      metadata: { result },
    });

    return { result };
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

    // Holding the elevated role/scope only proves this actor is the kind of
    // caller allowed to ASK for full detail — it says nothing about whether
    // THIS patient has actually consented to THIS facility seeing it. A
    // registry admin is platform oversight, not a facility, and is exempt
    // for the same reason they're exempt from facility-scoped consent
    // grants everywhere else (org approval, duplicate merge). Every other
    // caller must clear the same canonical consent check every other
    // full-record access goes through — see ARCHITECTURE.md §4.
    const isRegistryAdmin =
      actor.type === 'STAFF_USER' && actor.isRegistryAdmin;
    if (wantFull && !isRegistryAdmin) {
      // canSeeFull guarantees actor.type is STAFF_USER or SERVICE_CREDENTIAL
      // here — a PATIENT actor never satisfies canSeeFull.
      if (actor.type !== 'STAFF_USER' && actor.type !== 'SERVICE_CREDENTIAL') {
        throw new ForbiddenException('Not permitted');
      }
      const requestedByActorId =
        actor.type === 'STAFF_USER' ? actor.staffUserId : actor.credentialId;
      const verifyResult = await this.consentVerification.verify({
        patientId: live.id,
        granteeType: 'FACILITY',
        granteeId: actor.organizationId,
        scope: 'FULL_RECORD',
        requestedByActorType: actor.type,
        requestedByActorId,
        requestedByOrganizationId: actor.organizationId,
      });
      if (!verifyResult.allow) {
        throw new ForbiddenException(
          'No active consent grant for full patient detail',
        );
      }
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
        actor.type !== 'PATIENT' && actor.type !== 'TECHNICIAN'
          ? actor.organizationId
          : undefined,
      action: wantFull ? 'PATIENT_READ_FULL' : 'PATIENT_READ_MASKED',
      outcome: 'ALLOW',
      targetPatientId: live.id,
    });

    return wantFull ? this.toFullView(live) : this.toMaskedView(live);
  }

  async merge(loserId: string, survivorId: string, admin: Actor) {
    if (loserId === survivorId)
      throw new ConflictException('Cannot merge a patient into itself');

    // Serializable so two concurrent opposite-direction merges (A into B,
    // B into A) can't both pass their pre-write checks — one must abort
    // and retry once the other commits, rather than the two writes
    // together forming a mergedIntoId cycle that would infinite-loop
    // every future resolveLive() call on either patient.
    const { loser, survivor, updated } = await this.prisma.$transaction(
      async (tx) => {
        const loserRow = await tx.patient.findUnique({
          where: { id: loserId },
        });
        if (!loserRow) throw new NotFoundException('Patient not found');
        const survivorRow = await tx.patient.findUnique({
          where: { id: survivorId },
        });
        if (!survivorRow) throw new NotFoundException('Patient not found');
        if (survivorRow.mergedIntoId) {
          throw new ConflictException(
            'Target patient has itself been merged elsewhere',
          );
        }
        if (loserRow.mergedIntoId) {
          throw new ConflictException(
            'Source patient has already been merged elsewhere',
          );
        }

        const updatedRow = await tx.patient.update({
          where: { id: loserRow.id },
          data: { mergedIntoId: survivorRow.id },
        });
        return { loser: loserRow, survivor: survivorRow, updated: updatedRow };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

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

  async decryptEmail(patient: Patient): Promise<string | null> {
    if (!patient.emailEncrypted) return null;
    return this.encryption.decrypt(
      patient.emailEncrypted as unknown as EnvelopeCiphertext,
    );
  }

  /** Called only from OtpService.requestOtp when a patient picks the email
   *  channel and supplies a new address (first time, or updating it) —
   *  never exposed as its own endpoint. */
  async setEmail(patientId: string, email: string): Promise<void> {
    const emailEncrypted = await this.encryption.encrypt(email);
    await this.prisma.patient.update({
      where: { id: patientId },
      data: { emailEncrypted },
    });
  }

  async decryptWhatsappNumber(patient: Patient): Promise<string | null> {
    if (!patient.whatsappNumberEncrypted) return null;
    return this.encryption.decrypt(
      patient.whatsappNumberEncrypted as unknown as EnvelopeCiphertext,
    );
  }

  /** Called only from OtpService.requestOtp when a patient supplies a
   *  WhatsApp number different from their phone-of-record. */
  async setWhatsappNumber(
    patientId: string,
    whatsappNumber: string,
  ): Promise<void> {
    const whatsappNumberEncrypted =
      await this.encryption.encrypt(whatsappNumber);
    await this.prisma.patient.update({
      where: { id: patientId },
      data: { whatsappNumberEncrypted },
    });
  }

  /** Follows the mergedIntoId chain to the live record — every read path
   *  must go through this. The visited-id guard is defense-in-depth: merge()
   *  is written to make a cycle impossible, but this stops an infinite loop
   *  cold rather than trusting that invariant everywhere it's read. */
  async resolveLive(patient: Patient): Promise<Patient> {
    let current = patient;
    const visited = new Set<string>([current.id]);
    while (current.mergedIntoId) {
      if (visited.has(current.mergedIntoId)) {
        throw new ConflictException(
          `Patient merge chain cycle detected at ${current.id}`,
        );
      }
      const next = await this.prisma.patient.findUnique({
        where: { id: current.mergedIntoId },
      });
      if (!next) break;
      visited.add(next.id);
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

  /** GET /patients/me — a patient reading their own record is a different
   *  case from every other read path above: no consent gate applies (you
   *  don't need a facility's permission to see your own data), but they
   *  should still see their own phone/email/verification status, which the
   *  masked view (built for a facility with no consent grant) deliberately
   *  hides. */
  async getSelf(patientId: string) {
    const patient = await this.requirePatient(patientId);
    const live = await this.resolveLive(patient);
    const [phone, email, nationalId] = await Promise.all([
      this.decryptPhone(live),
      this.decryptEmail(live),
      this.encryption.decrypt(
        live.nationalIdEncrypted as unknown as EnvelopeCiphertext,
      ),
    ]);
    return {
      ...this.toMaskedView(live),
      phone,
      email,
      maskedNationalId: maskNationalId(nationalId),
      // The patient's own SHA-256 of their normalized national ID, so a
      // participating system (Sudarad) that already holds the same hash on its
      // studies can match by ID — never by phone — without the registry ever
      // handing out the ID itself. Only ever returned to the patient's own token.
      nationalIdHash: live.nationalIdHash,
      identityVerifiedAt: live.identityVerifiedAt,
      hasAvatar: !!live.avatarStoragePath,
    };
  }

  /** Mints a short-lived, single-use code for the patient's own QR display
   *  — see PatientQrToken. Only the raw code is ever returned; the DB only
   *  ever holds its hash (redeemQrToken looks up BY that hash). */
  async mintQrToken(
    patientId: string,
  ): Promise<{ code: string; expiresAt: Date }> {
    const code = randomBytes(QR_CODE_BYTES).toString('base64url');
    const expiresAt = new Date(Date.now() + QR_TOKEN_TTL_SECONDS * 1000);

    await this.prisma.patientQrToken.create({
      data: { patientId, codeHash: sha256Hex(code), expiresAt },
    });

    await this.auditLog.record({
      actorType: 'PATIENT',
      actorId: patientId,
      action: 'PATIENT_QR_TOKEN_MINTED',
      outcome: 'ALLOW',
      targetPatientId: patientId,
    });

    return { code, expiresAt };
  }

  /** Registered on each step-up registry session (see the mobile app's
   *  RegistrySessionProvider — this session is short-lived, so the token is
   *  simply re-sent each time rather than needing its own refresh path).
   *  Consumed by NotificationsService for home-visit dispatch push events. */
  async registerFcmToken(patientId: string, token: string): Promise<void> {
    await this.prisma.patient.update({
      where: { id: patientId },
      data: { fcmToken: token },
    });
  }

  /** Redeems a scanned QR code for an org: single-use (consumedAt set
   *  atomically via the WHERE clause below, so two concurrent redeems can't
   *  both succeed), short-lived, and records a consent grant on success —
   *  presenting the QR IS the patient's in-the-moment authorization to
   *  share with this specific facility, the same way GrantedVia.PATIENT_APP
   *  already models elsewhere. Returns enough identity for the facility to
   *  register the patient or link a study, nothing more (no phone). */
  async redeemQrToken(rawCode: string, actor: Actor) {
    if (actor.type !== 'SERVICE_CREDENTIAL') {
      throw new ForbiddenException('Not permitted');
    }
    const codeHash = sha256Hex(rawCode);

    // The UPDATE's WHERE clause re-checks consumedAt/expiresAt at the
    // database level, not just in application code — this is what makes
    // concurrent redemption attempts safe, matching ConsumedAssertionJti's
    // "the constraint IS the guard" approach for token-exchange replay.
    const { count } = await this.prisma.patientQrToken.updateMany({
      where: { codeHash, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date(), consumedByOrgId: actor.organizationId },
    });

    if (count === 0) {
      await this.auditLog.record({
        actorType: 'SERVICE_CREDENTIAL',
        actorId: actor.credentialId,
        organizationId: actor.organizationId,
        action: 'PATIENT_QR_EXCHANGE',
        outcome: 'DENY',
      });
      throw new NotFoundException('Invalid, expired, or already-used code');
    }

    const token = await this.prisma.patientQrToken.findUniqueOrThrow({
      where: { codeHash },
    });
    const patient = await this.requirePatient(token.patientId);
    const live = await this.resolveLive(patient);
    const nationalId = await this.encryption.decrypt(
      live.nationalIdEncrypted as unknown as EnvelopeCiphertext,
    );

    await this.consentService.grantFromQrRedeem(live.id, actor.organizationId);

    await this.auditLog.record({
      actorType: 'SERVICE_CREDENTIAL',
      actorId: actor.credentialId,
      organizationId: actor.organizationId,
      action: 'PATIENT_QR_EXCHANGE',
      outcome: 'ALLOW',
      targetPatientId: live.id,
    });

    return {
      id: live.id,
      idType: live.idType,
      guardianRelationship: live.guardianRelationship,
      name: live.name,
      dob: live.dob,
      sex: live.sex,
      nationalId,
    };
  }
}

function isUniqueConstraintViolation(err: unknown, field: string): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === 'P2002' &&
    Boolean(
      (err.meta?.target as string[] | string | undefined)
        ?.toString()
        .includes(field),
    )
  );
}
