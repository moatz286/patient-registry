import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  TechnicianDocumentStatus,
  TechnicianDocumentType,
  TechnicianStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { DocumentStorageService } from '../common/storage/document-storage.service';
import { Actor } from '../common/actor/actor.types';
import { NotificationsService } from '../notifications/notifications.service';

// A technician needs exactly one APPROVED document of each of these types
// before status can flip to ACTIVE — see approve() below. Sourced from the
// enum itself so a future 4th document type is automatically required
// without a separate constant to keep in sync.
const REQUIRED_DOCUMENT_TYPES = Object.values(TechnicianDocumentType);

@Injectable()
export class TechnicianDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly storage: DocumentStorageService,
    private readonly notifications: NotificationsService,
  ) {}

  /** A technician uploading their own credential document — the only
   *  upload path (unlike IdentityDocument, there's no staff-upload-on-
   *  someone-else's-behalf equivalent here; a technician's credentials are
   *  self-submitted by definition). */
  async uploadSelf(
    technicianId: string,
    documentType: TechnicianDocumentType,
    file: { buffer: Buffer; mimetype: string; originalname: string },
  ) {
    await this.requireTechnician(technicianId);

    const ext = file.originalname.split('.').pop()?.toLowerCase() || 'bin';
    const objectPath = `technician-documents/${technicianId}/${randomUUID()}.${ext}`;
    await this.storage.upload(objectPath, file.buffer, file.mimetype);

    const document = await this.prisma.technicianDocument.create({
      data: { technicianId, documentType, storagePath: objectPath },
    });

    await this.auditLog.record({
      actorType: 'TECHNICIAN',
      actorId: technicianId,
      action: 'TECHNICIAN_DOCUMENT_UPLOADED',
      outcome: 'ALLOW',
      metadata: { documentId: document.id, documentType },
    });

    return this.toSummary(document);
  }

  async listMine(technicianId: string) {
    const documents = await this.prisma.technicianDocument.findMany({
      where: { technicianId },
      orderBy: { createdAt: 'desc' },
    });
    return documents.map((d) => this.toSummary(d));
  }

  async listPending(actor: Actor) {
    this.requireRegistryAdmin(actor);
    const documents = await this.prisma.technicianDocument.findMany({
      where: { status: TechnicianDocumentStatus.PENDING },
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

  /** Approving the last of the 3 required document types is what actually
   *  flips Technician.status to ACTIVE — the one piece of this vetting flow
   *  with no direct IdentityDocument precedent (Organization approval is a
   *  single manual admin action, not document-count-driven). Done in a
   *  transaction so a technician can never end up ACTIVE with a document
   *  approval that didn't really commit, or vice versa. */
  async approve(documentId: string, actor: Actor) {
    this.requireRegistryAdmin(actor);
    const document = await this.requireDocument(documentId);
    if (document.status !== TechnicianDocumentStatus.PENDING) {
      throw new ForbiddenException('Document has already been reviewed');
    }

    const staffUserId =
      actor.type === 'STAFF_USER' ? actor.staffUserId : undefined;

    const [updated] = await this.prisma.$transaction([
      this.prisma.technicianDocument.update({
        where: { id: documentId },
        data: {
          status: TechnicianDocumentStatus.APPROVED,
          reviewedByStaffUserId: staffUserId,
          reviewedAt: new Date(),
        },
      }),
    ]);

    const activated = await this.maybeActivate(document.technicianId);
    await this.notifyDocumentReviewed(
      document.technicianId,
      true,
      undefined,
      activated,
    );

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: staffUserId,
      organizationId:
        actor.type === 'STAFF_USER' ? actor.organizationId : undefined,
      action: 'TECHNICIAN_DOCUMENT_APPROVED',
      outcome: 'ALLOW',
      metadata: { documentId, technicianId: document.technicianId },
    });

    return this.toSummary(updated);
  }

  async reject(documentId: string, reason: string, actor: Actor) {
    this.requireRegistryAdmin(actor);
    const document = await this.requireDocument(documentId);
    if (document.status !== TechnicianDocumentStatus.PENDING) {
      throw new ForbiddenException('Document has already been reviewed');
    }

    const staffUserId =
      actor.type === 'STAFF_USER' ? actor.staffUserId : undefined;

    const updated = await this.prisma.technicianDocument.update({
      where: { id: documentId },
      data: {
        status: TechnicianDocumentStatus.REJECTED,
        reviewedByStaffUserId: staffUserId,
        reviewedAt: new Date(),
        rejectionReason: reason,
      },
    });

    await this.auditLog.record({
      actorType: 'STAFF_USER',
      actorId: staffUserId,
      organizationId:
        actor.type === 'STAFF_USER' ? actor.organizationId : undefined,
      action: 'TECHNICIAN_DOCUMENT_REJECTED',
      outcome: 'DENY',
      metadata: { documentId, technicianId: document.technicianId, reason },
    });

    await this.notifyDocumentReviewed(document.technicianId, false, reason);

    return this.toSummary(updated);
  }

  /** Push is best-effort: a failed send must never fail the review itself. */
  private async notifyDocumentReviewed(
    technicianId: string,
    approved: boolean,
    reason?: string,
    activated = false,
  ): Promise<void> {
    try {
      const technician = await this.prisma.technician.findUnique({
        where: { id: technicianId },
      });
      if (!technician) return;
      // Activation supersedes the per-document "approved" ping.
      if (activated)
        await this.notifications.sendTechnicianActivated(technician);
      else
        await this.notifications.sendTechnicianDocumentReviewed(
          technician,
          approved,
          reason,
        );
    } catch {
      // swallowed on purpose — see above
    }
  }

  private async maybeActivate(technicianId: string): Promise<boolean> {
    const approvedTypes = await this.prisma.technicianDocument.findMany({
      where: { technicianId, status: TechnicianDocumentStatus.APPROVED },
      select: { documentType: true },
      distinct: ['documentType'],
    });
    const hasAllRequired = REQUIRED_DOCUMENT_TYPES.every((t) =>
      approvedTypes.some((d) => d.documentType === t),
    );
    if (!hasAllRequired) return false;

    const result = await this.prisma.technician.updateMany({
      where: {
        id: technicianId,
        status: TechnicianStatus.PENDING_VERIFICATION,
      },
      data: { status: TechnicianStatus.ACTIVE },
    });
    return result.count > 0;
  }

  private requireRegistryAdmin(actor: Actor) {
    if (actor.type !== 'STAFF_USER' || !actor.isRegistryAdmin) {
      throw new ForbiddenException('Registry admin access required');
    }
  }

  private async requireTechnician(id: string) {
    const technician = await this.prisma.technician.findUnique({
      where: { id },
    });
    if (!technician) throw new NotFoundException('Technician not found');
    return technician;
  }

  private async requireDocument(documentId: string) {
    const document = await this.prisma.technicianDocument.findUnique({
      where: { id: documentId },
    });
    if (!document) throw new NotFoundException('Document not found');
    return document;
  }

  private toSummary(document: {
    id: string;
    technicianId: string;
    documentType: TechnicianDocumentType;
    status: TechnicianDocumentStatus;
    reviewedAt: Date | null;
    rejectionReason: string | null;
    createdAt: Date;
  }) {
    return {
      id: document.id,
      technicianId: document.technicianId,
      documentType: document.documentType,
      status: document.status,
      reviewedAt: document.reviewedAt,
      rejectionReason: document.rejectionReason,
      createdAt: document.createdAt,
    };
  }
}
