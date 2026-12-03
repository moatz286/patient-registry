import { NotificationsService } from '../notifications/notifications.service';
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  IdentityDocumentStatus,
  IdentityDocumentType,
  Sex,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { DocumentStorageService } from '../common/storage/document-storage.service';
import { Actor } from '../common/actor/actor.types';

@Injectable()
export class IdentityDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly storage: DocumentStorageService,
    private readonly notifications: NotificationsService,
  ) {}

  async upload(
    patientId: string,
    documentType: IdentityDocumentType,
    file: { buffer: Buffer; mimetype: string; originalname: string },
    actor: Actor,
  ) {
    if (actor.type !== 'STAFF_USER') {
      throw new ForbiddenException('Not permitted');
    }
    await this.requirePatient(patientId);

    const ext = file.originalname.split('.').pop()?.toLowerCase() || 'bin';
    const objectPath = `identity-documents/${patientId}/${randomUUID()}.${ext}`;
    await this.storage.upload(objectPath, file.buffer, file.mimetype);

    const document = await this.prisma.identityDocument.create({
      data: {
        patientId,
        documentType,
        storagePath: objectPath,
        uploadedByOrgId: actor.organizationId,
        uploadedByActorId: actor.staffUserId,
      },
    });

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: actor.staffUserId,
      organizationId: actor.organizationId,
      action: 'IDENTITY_DOCUMENT_UPLOADED',
      outcome: 'ALLOW',
      targetPatientId: patientId,
      metadata: { documentId: document.id, documentType },
    });

    return this.toSummary(document);
  }

  /** A patient uploading their own document, extracted client-side (OCR
   *  name/dob/sex, and optionally a face-cropped avatar) — never trusted
   *  until a registry admin approves it (see approve() below), which is
   *  exactly the review gate staff uploads already go through. Requires a
   *  genuine PATIENT-actor registry session (national ID + OTP against
   *  this service directly) — deliberately facility-agnostic, since the
   *  registry is meant to serve any participating facility's app, not just
   *  one, and a broker/service-credential path would tie this to whichever
   *  facility happened to build it first. */
  async uploadSelf(
    patientId: string,
    dto: {
      documentType: IdentityDocumentType;
      proposedName?: string;
      proposedDob?: string;
      proposedSex?: Sex;
    },
    file: { buffer: Buffer; mimetype: string; originalname: string },
    avatarFile?: { buffer: Buffer; mimetype: string },
  ) {
    await this.requirePatient(patientId);

    const ext = file.originalname.split('.').pop()?.toLowerCase() || 'bin';
    const objectPath = `identity-documents/${patientId}/${randomUUID()}.${ext}`;
    await this.storage.upload(objectPath, file.buffer, file.mimetype);

    let proposedAvatarStoragePath: string | undefined;
    if (avatarFile) {
      proposedAvatarStoragePath = `identity-documents/${patientId}/avatar-${randomUUID()}.jpg`;
      await this.storage.upload(
        proposedAvatarStoragePath,
        avatarFile.buffer,
        avatarFile.mimetype,
      );
    }

    const document = await this.prisma.identityDocument.create({
      data: {
        patientId,
        documentType: dto.documentType,
        storagePath: objectPath,
        uploadedByActorId: patientId,
        proposedName: dto.proposedName,
        proposedDob: dto.proposedDob ? new Date(dto.proposedDob) : undefined,
        proposedSex: dto.proposedSex,
        proposedAvatarStoragePath,
      },
    });

    await this.auditLog.record({
      actorType: 'PATIENT',
      actorId: patientId,
      action: 'IDENTITY_DOCUMENT_UPLOADED',
      outcome: 'ALLOW',
      targetPatientId: patientId,
      metadata: {
        documentId: document.id,
        documentType: dto.documentType,
        selfUpload: true,
      },
    });

    return this.toSummary(document);
  }

  async listForPatient(patientId: string, actor: Actor) {
    const isSelf = actor.type === 'PATIENT' && actor.patientId === patientId;
    if (actor.type !== 'STAFF_USER' && !isSelf) {
      throw new ForbiddenException('Not permitted');
    }
    await this.requirePatient(patientId);

    const documents = await this.prisma.identityDocument.findMany({
      where:
        actor.type === 'STAFF_USER'
          ? actor.isRegistryAdmin
            ? { patientId }
            : { patientId, uploadedByOrgId: actor.organizationId }
          : { patientId },
      orderBy: { createdAt: 'desc' },
    });
    return documents.map((d) => this.toSummary(d));
  }

  /** A patient's own uploaded avatar, if a self-uploaded document proposing
   *  one has since been approved — the same short-lived-signed-URL pattern
   *  as getReviewUrl(), just self-service instead of admin-gated. */
  async getSelfAvatarUrl(patientId: string): Promise<{ url: string | null }> {
    const patient = await this.requirePatient(patientId);
    if (!patient.avatarStoragePath) return { url: null };
    const url = await this.storage.getSignedReadUrl(
      patient.avatarStoragePath,
      60,
    );
    return { url };
  }

  async listPending(actor: Actor) {
    this.requireRegistryAdmin(actor);
    const documents = await this.prisma.identityDocument.findMany({
      where: { status: IdentityDocumentStatus.PENDING },
      orderBy: { createdAt: 'asc' },
    });
    return documents.map((d) => this.toSummary(d));
  }

  async getReviewUrl(documentId: string, actor: Actor) {
    this.requireRegistryAdmin(actor);
    const document = await this.requireDocument(documentId);
    const url = await this.storage.getSignedReadUrl(document.storagePath);
    return { url };
  }

  // Approval is the only application path that sets Patient.identityVerifiedAt
  // — a stronger identity signal than phoneVerifiedAt (which only proves
  // phone possession, not that the person is who the document says).
  async approve(documentId: string, actor: Actor) {
    this.requireRegistryAdmin(actor);
    const document = await this.requireDocument(documentId);
    if (document.status !== IdentityDocumentStatus.PENDING) {
      throw new ForbiddenException('Document has already been reviewed');
    }

    // A self-uploaded document's proposed name/dob/sex/avatar are only ever
    // applied to the Patient record here — at the moment a registry admin
    // approves the source document they were extracted from, never earlier.
    const [updated] = await this.prisma.$transaction([
      this.prisma.identityDocument.update({
        where: { id: documentId },
        data: {
          status: IdentityDocumentStatus.APPROVED,
          reviewedByStaffUserId:
            actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
          reviewedAt: new Date(),
        },
      }),
      this.prisma.patient.update({
        where: { id: document.patientId },
        data: {
          identityVerifiedAt: new Date(),
          ...(document.proposedName ? { name: document.proposedName } : {}),
          ...(document.proposedDob ? { dob: document.proposedDob } : {}),
          ...(document.proposedSex ? { sex: document.proposedSex } : {}),
          ...(document.proposedAvatarStoragePath
            ? { avatarStoragePath: document.proposedAvatarStoragePath }
            : {}),
        },
      }),
    ]);

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
      organizationId:
        actor.type === 'STAFF_USER' ? actor.organizationId : undefined,
      action: 'IDENTITY_DOCUMENT_APPROVED',
      outcome: 'ALLOW',
      targetPatientId: document.patientId,
      metadata: { documentId },
    });

    await this.notifyReviewed(document.patientId, true);

    return this.toSummary(updated);
  }

  async reject(documentId: string, reason: string, actor: Actor) {
    this.requireRegistryAdmin(actor);
    const document = await this.requireDocument(documentId);
    if (document.status !== IdentityDocumentStatus.PENDING) {
      throw new ForbiddenException('Document has already been reviewed');
    }

    const updated = await this.prisma.identityDocument.update({
      where: { id: documentId },
      data: {
        status: IdentityDocumentStatus.REJECTED,
        reviewedByStaffUserId:
          actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
        reviewedAt: new Date(),
        rejectionReason: reason,
      },
    });

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: actor.type === 'STAFF_USER' ? actor.staffUserId : undefined,
      organizationId:
        actor.type === 'STAFF_USER' ? actor.organizationId : undefined,
      action: 'IDENTITY_DOCUMENT_REJECTED',
      outcome: 'DENY',
      targetPatientId: document.patientId,
      metadata: { documentId, reason },
    });

    await this.notifyReviewed(document.patientId, false, reason);

    return this.toSummary(updated);
  }

  /** Push is best-effort: a failed send must never fail the review itself. */
  private async notifyReviewed(
    patientId: string,
    approved: boolean,
    reason?: string,
  ): Promise<void> {
    try {
      const patient = await this.prisma.patient.findUnique({
        where: { id: patientId },
      });
      if (patient)
        await this.notifications.sendIdentityDocumentReviewed(
          patient,
          approved,
          reason,
        );
    } catch {
      // swallowed on purpose — see above
    }
  }

  private requireRegistryAdmin(actor: Actor) {
    if (actor.type !== 'STAFF_USER' || !actor.isRegistryAdmin) {
      throw new ForbiddenException('Registry admin access required');
    }
  }

  private async requirePatient(patientId: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    return patient;
  }

  private async requireDocument(documentId: string) {
    const document = await this.prisma.identityDocument.findUnique({
      where: { id: documentId },
    });
    if (!document) throw new NotFoundException('Document not found');
    return document;
  }

  // storagePath is an internal object path, never returned — the only read
  // access is a fresh, short-lived signed URL minted on demand by
  // getReviewUrl(), never embedded in a list response ahead of time.
  private toSummary(document: {
    id: string;
    patientId: string;
    documentType: IdentityDocumentType;
    status: IdentityDocumentStatus;
    uploadedByOrgId: string | null;
    reviewedAt: Date | null;
    rejectionReason: string | null;
    createdAt: Date;
  }) {
    return {
      id: document.id,
      patientId: document.patientId,
      documentType: document.documentType,
      status: document.status,
      uploadedByOrgId: document.uploadedByOrgId,
      reviewedAt: document.reviewedAt,
      rejectionReason: document.rejectionReason,
      createdAt: document.createdAt,
    };
  }
}
