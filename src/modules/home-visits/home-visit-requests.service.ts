import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  HomeVisitPriceTier,
  HomeVisitRequest,
  HomeVisitServiceType,
  HomeVisitStatus,
  HomeVisitUrgency,
} from '@prisma/client';
import { addHours } from 'date-fns';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { EnvelopeEncryptionService } from '../common/crypto/envelope-encryption.service';
import { EnvelopeCiphertext } from '../common/crypto/encryption.types';
import { haversineDistanceKm } from '../common/matching/geo.util';
import { Actor } from '../common/actor/actor.types';
import { DocumentStorageService } from '../common/storage/document-storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateHomeVisitRequestDto } from './dto/create-home-visit-request.dto';
import { TechnicianDrivableStatus } from './dto/update-visit-progress.dto';
import {
  HOME_VISIT_AVERAGE_SPEED_KMH,
  HOME_VISIT_SLA_EMERGENCY_HOURS,
  HOME_VISIT_SLA_ROUTINE_HOURS,
} from './home-visit.constants';
import { HomeVisitDispatchService } from './home-visit-dispatch.service';

// A visit's own status can only move forward one step at a time through
// this endpoint — never skip (e.g. straight to COMPLETED) and never move
// backward. Enforced here since Prisma has no state-machine primitive.
const ALLOWED_PROGRESS_TRANSITIONS: Record<string, TechnicianDrivableStatus> = {
  [HomeVisitStatus.MATCHED]: 'EN_ROUTE',
  [HomeVisitStatus.EN_ROUTE]: 'IN_PROGRESS',
  [HomeVisitStatus.IN_PROGRESS]: 'COMPLETED',
};

function resultsFileFilter(mimetype: string): boolean {
  // Scan-export formats only — DICOM plus common portable-ultrasound still
  // export formats. This blocks obviously-wrong uploads (e.g. a video) but
  // is not itself the privacy control: the real guarantee is that
  // sudacare-technician's job screens expose no camera-capture affordance
  // at all, documented in docs/PRIVACY_HOME_VISIT.md — an image mimetype
  // check alone can't distinguish a scan export from a phone photo.
  return mimetype.startsWith('image/') || mimetype === 'application/dicom';
}

@Injectable()
export class HomeVisitRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly encryption: EnvelopeEncryptionService,
    private readonly dispatch: HomeVisitDispatchService,
    private readonly storage: DocumentStorageService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Called by either a PATIENT (self-request) or a STAFF_USER/org
   *  (on a patient's behalf) — exactly one of patientId/requestingOrgId ends
   *  up set, matching the schema's XOR comment. No org-ownership check on
   *  patientId for the STAFF_USER path — patient-registry already treats
   *  patient records as shared national-registry data any org can act on
   *  (same convention as IdentityDocumentsService), not org-siloed. */
  async create(
    dto: CreateHomeVisitRequestDto,
    actor: Actor,
  ): Promise<{ id: string }> {
    let patientId: string | undefined;
    let requestingOrgId: string | undefined;

    if (actor.type === 'PATIENT') {
      patientId = actor.patientId;
    } else if (actor.type === 'STAFF_USER') {
      if (!dto.patientId) {
        throw new BadRequestException(
          'patientId is required when requesting on a patient’s behalf',
        );
      }
      const patient = await this.prisma.patient.findUnique({
        where: { id: dto.patientId },
      });
      if (!patient) throw new NotFoundException('Patient not found');
      patientId = patient.id;
      requestingOrgId = actor.organizationId;
    } else {
      throw new ForbiddenException('Not permitted');
    }

    if (
      dto.serviceType === HomeVisitServiceType.ULTRASOUND &&
      !dto.ultrasoundArea
    ) {
      throw new BadRequestException(
        'ultrasoundArea is required for ultrasound requests',
      );
    }

    const addressEncrypted = await this.encryption.encrypt(dto.address);
    const slaHours =
      dto.urgency === HomeVisitUrgency.EMERGENCY
        ? HOME_VISIT_SLA_EMERGENCY_HOURS
        : HOME_VISIT_SLA_ROUTINE_HOURS;

    // priceTier is forced deterministically wherever the schema-level
    // comment says it must be (EMERGENCY always ends up TECHNICIAN_OWNED_SCANNER,
    // since the hard scanner filter guarantees it; CATHETER_PLACEMENT has no
    // real scanner dimension). Only ROUTINE+ULTRASOUND is genuinely unknown
    // at creation time — defaults to PLATFORM_ARRANGED and gets corrected to
    // match the actual matched technician once dispatch resolves one (see
    // HomeVisitDispatchService.respondToOffer).
    const priceTier: HomeVisitPriceTier =
      dto.urgency === HomeVisitUrgency.EMERGENCY ||
      dto.serviceType === HomeVisitServiceType.CATHETER_PLACEMENT
        ? HomeVisitPriceTier.TECHNICIAN_OWNED_SCANNER
        : HomeVisitPriceTier.PLATFORM_ARRANGED;

    const request = await this.prisma.homeVisitRequest.create({
      data: {
        patientId,
        requestingOrgId,
        serviceType: dto.serviceType,
        ultrasoundArea: dto.ultrasoundArea,
        urgency: dto.urgency,
        lat: dto.lat,
        lng: dto.lng,
        addressEncrypted,
        priceTier,
        slaDeadline: addHours(new Date(), slaHours),
      },
    });

    await this.auditLog.record({
      actorType: actor.type === 'PATIENT' ? 'PATIENT' : 'STAFF_USER',
      actorId: actor.type === 'PATIENT' ? actor.patientId : actor.staffUserId,
      organizationId: requestingOrgId,
      targetPatientId: patientId,
      action: 'HOME_VISIT_REQUESTED',
      outcome: 'ALLOW',
      metadata: {
        requestId: request.id,
        serviceType: dto.serviceType,
        urgency: dto.urgency,
      },
    });

    // Fire the first dispatch attempt immediately rather than waiting for
    // the next watchdog tick — a patient who just submitted an EMERGENCY
    // request shouldn't wait up to a full cron interval for the first offer.
    await this.dispatch.dispatch(request.id);

    return { id: request.id };
  }

  /** Technician-driven status progression: MATCHED → EN_ROUTE → IN_PROGRESS
   *  → COMPLETED. Only the matched technician may drive it — see
   *  ALLOWED_PROGRESS_TRANSITIONS for the one-step-at-a-time rule. */
  async updateProgress(
    id: string,
    status: TechnicianDrivableStatus,
    technicianId: string,
  ) {
    const request = await this.requireRequest(id);
    if (request.technicianId !== technicianId)
      throw new ForbiddenException('Not permitted');
    if (ALLOWED_PROGRESS_TRANSITIONS[request.status] !== status) {
      throw new BadRequestException(
        `Cannot move from ${request.status} to ${status}`,
      );
    }

    const updated = await this.prisma.homeVisitRequest.update({
      where: { id },
      data: { status },
    });

    if (request.patientId) {
      const patient = await this.prisma.patient.findUnique({
        where: { id: request.patientId },
      });
      if (patient) {
        if (status === 'EN_ROUTE')
          await this.notifications.sendHomeVisitEnRoute(patient, id);
        else if (status === 'IN_PROGRESS')
          await this.notifications.sendHomeVisitInProgress(patient, id);
        else if (status === 'COMPLETED')
          await this.notifications.sendHomeVisitCompleted(patient, id);
      }
    }

    await this.auditLog.record({
      actorType: 'TECHNICIAN',
      actorId: technicianId,
      action: `HOME_VISIT_${status}`,
      outcome: 'ALLOW',
      metadata: { requestId: id },
    });

    return this.toView(updated, { type: 'TECHNICIAN', technicianId });
  }

  /** Auto-synced from the portable device at job completion, or manually
   *  uploaded by the technician — either way lands here, the only
   *  results-upload path. Requires IN_PROGRESS (results only make sense
   *  once the technician is actually at the visit) but does not itself
   *  transition status to COMPLETED — that's still a separate explicit
   *  updateProgress('COMPLETED') call, since uploading results and finishing
   *  the visit are logically distinct actions. */
  async uploadResults(
    id: string,
    technicianId: string,
    file: { buffer: Buffer; mimetype: string; originalname: string },
  ) {
    const request = await this.requireRequest(id);
    if (request.technicianId !== technicianId)
      throw new ForbiddenException('Not permitted');
    if (
      request.status !== HomeVisitStatus.IN_PROGRESS &&
      request.status !== HomeVisitStatus.COMPLETED
    ) {
      throw new BadRequestException(
        'Results can only be uploaded once the visit is in progress',
      );
    }
    if (!resultsFileFilter(file.mimetype)) {
      throw new BadRequestException('Only image or DICOM files are allowed');
    }

    const ext = file.originalname.split('.').pop()?.toLowerCase() || 'bin';
    const objectPath = `home-visit-results/${id}/${randomUUID()}.${ext}`;
    await this.storage.upload(objectPath, file.buffer, file.mimetype);

    await this.prisma.homeVisitResultFile.create({
      data: { requestId: id, storagePath: objectPath, mimeType: file.mimetype },
    });

    const updated = await this.prisma.homeVisitRequest.update({
      where: { id },
      data: { resultsUploadedAt: new Date() },
    });

    if (request.patientId) {
      const patient = await this.prisma.patient.findUnique({
        where: { id: request.patientId },
      });
      if (patient)
        await this.notifications.sendHomeVisitResultsReady(patient, id);
    }

    await this.auditLog.record({
      actorType: 'TECHNICIAN',
      actorId: technicianId,
      action: 'HOME_VISIT_RESULTS_UPLOADED',
      outcome: 'ALLOW',
      metadata: { requestId: id, objectPath },
    });

    return this.toView(updated, { type: 'TECHNICIAN', technicianId });
  }

  /** Signed read URLs for a completed visit's uploaded scan files — same
   *  short-lived-link discipline as TechnicianDocument review, gated by the
   *  same view permission as the request itself. */
  async listResultUrls(
    id: string,
    actor: Actor,
  ): Promise<{ url: string; uploadedAt: Date }[]> {
    const request = await this.requireRequest(id);
    this.assertCanView(request, actor);

    const files = await this.prisma.homeVisitResultFile.findMany({
      where: { requestId: id },
      orderBy: { uploadedAt: 'asc' },
    });

    return Promise.all(
      files.map(async (file) => ({
        url: await this.storage.getSignedReadUrl(file.storagePath),
        uploadedAt: file.uploadedAt,
      })),
    );
  }

  async findOne(id: string, actor: Actor) {
    const request = await this.requireRequest(id);
    this.assertCanView(request, actor);
    return this.toView(request, actor);
  }

  async listMine(actor: Actor) {
    if (actor.type === 'PATIENT') {
      const requests = await this.prisma.homeVisitRequest.findMany({
        where: { patientId: actor.patientId },
        orderBy: { createdAt: 'desc' },
      });
      return Promise.all(requests.map((r) => this.toView(r, actor)));
    }
    if (actor.type === 'STAFF_USER') {
      const requests = await this.prisma.homeVisitRequest.findMany({
        where: { requestingOrgId: actor.organizationId },
        orderBy: { createdAt: 'desc' },
      });
      return Promise.all(requests.map((r) => this.toView(r, actor)));
    }
    if (actor.type === 'TECHNICIAN') {
      const requests = await this.prisma.homeVisitRequest.findMany({
        where: { technicianId: actor.technicianId },
        orderBy: { createdAt: 'desc' },
      });
      return Promise.all(requests.map((r) => this.toView(r, actor)));
    }
    throw new ForbiddenException('Not permitted');
  }

  async cancel(id: string, reason: string | undefined, actor: Actor) {
    const request = await this.requireRequest(id);
    this.assertCanView(request, actor);
    if (
      request.status === HomeVisitStatus.COMPLETED ||
      request.status === HomeVisitStatus.CANCELLED
    ) {
      throw new BadRequestException('Request can no longer be cancelled');
    }

    const updated = await this.prisma.homeVisitRequest.update({
      where: { id },
      data: {
        status: HomeVisitStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelReason: reason,
      },
    });

    await this.prisma.homeVisitOffer.updateMany({
      where: { requestId: id, response: 'PENDING' },
      data: { response: 'EXPIRED', respondedAt: new Date() },
    });

    // Tell whoever didn't cancel: the technician when the patient (or staff)
    // cancels, the patient when the technician (or staff) does.
    if (actor.type !== 'PATIENT' && request.patientId) {
      const patient = await this.prisma.patient.findUnique({
        where: { id: request.patientId },
      });
      if (patient)
        await this.notifications.sendHomeVisitCancelledToPatient(patient, id);
    }
    if (actor.type !== 'TECHNICIAN' && request.technicianId) {
      const technician = await this.prisma.technician.findUnique({
        where: { id: request.technicianId },
      });
      if (technician)
        await this.notifications.sendHomeVisitCancelledToTechnician(
          technician,
          id,
        );
    }

    await this.auditLog.record({
      actorType:
        actor.type === 'PATIENT'
          ? 'PATIENT'
          : actor.type === 'TECHNICIAN'
            ? 'TECHNICIAN'
            : 'STAFF_USER',
      actorId:
        actor.type === 'PATIENT'
          ? actor.patientId
          : actor.type === 'TECHNICIAN'
            ? actor.technicianId
            : actor.type === 'STAFF_USER'
              ? actor.staffUserId
              : undefined,
      action: 'HOME_VISIT_CANCELLED',
      outcome: 'ALLOW',
      metadata: { requestId: id, reason },
    });

    return this.toView(updated, actor);
  }

  async rate(
    id: string,
    rating: number,
    comment: string | undefined,
    actor: Actor,
  ) {
    if (actor.type !== 'PATIENT') throw new ForbiddenException('Not permitted');
    const request = await this.requireRequest(id);
    if (request.patientId !== actor.patientId)
      throw new ForbiddenException('Not permitted');
    if (request.status !== HomeVisitStatus.COMPLETED) {
      throw new BadRequestException('Only a completed visit can be rated');
    }
    if (request.rating != null) {
      throw new BadRequestException('This visit has already been rated');
    }

    const updated = await this.prisma.homeVisitRequest.update({
      where: { id },
      data: { rating, ratingComment: comment },
    });

    if (request.technicianId) {
      const technician = await this.prisma.technician.findUnique({
        where: { id: request.technicianId },
      });
      if (technician) {
        const newTotal = technician.totalReviews + 1;
        const newAverage =
          (technician.rating * technician.totalReviews + rating) / newTotal;
        await this.prisma.technician.update({
          where: { id: technician.id },
          data: { rating: newAverage, totalReviews: newTotal },
        });
      }
    }

    return this.toView(updated, actor);
  }

  /** ETA is computed on read from the technician's last location ping, never
   *  stored/pushed — see the plan's live-tracking section. Returns null
   *  whenever it can't be meaningfully computed (no technician yet, no
   *  recent location, or not currently EN_ROUTE). */
  private computeEtaMinutes(
    request: HomeVisitRequest,
    technicianLat?: number | null,
    technicianLng?: number | null,
  ): number | null {
    if (request.status !== HomeVisitStatus.EN_ROUTE) return null;
    if (technicianLat == null || technicianLng == null) return null;
    const distanceKm = haversineDistanceKm(
      technicianLat,
      technicianLng,
      request.lat,
      request.lng,
    );
    return Math.round((distanceKm / HOME_VISIT_AVERAGE_SPEED_KMH) * 60);
  }

  private assertCanView(request: HomeVisitRequest, actor: Actor) {
    if (actor.type === 'PATIENT' && request.patientId === actor.patientId)
      return;
    if (
      actor.type === 'STAFF_USER' &&
      request.requestingOrgId === actor.organizationId
    )
      return;
    if (
      actor.type === 'TECHNICIAN' &&
      request.technicianId === actor.technicianId
    )
      return;
    if (actor.type === 'STAFF_USER' && actor.isRegistryAdmin) return;
    throw new ForbiddenException('Not permitted');
  }

  private async requireRequest(id: string): Promise<HomeVisitRequest> {
    const request = await this.prisma.homeVisitRequest.findUnique({
      where: { id },
    });
    if (!request) throw new NotFoundException('Home visit request not found');
    return request;
  }

  // Full street address (addressEncrypted) is only decrypted for the
  // patient/org who created the request, or the technician actually matched
  // to it — never for a technician just browsing pending offers (see
  // HomeVisitDispatchService's offer view, which uses lat/lng only).
  private async toView(request: HomeVisitRequest, actor: Actor) {
    const canSeeAddress =
      (actor.type === 'PATIENT' && request.patientId === actor.patientId) ||
      (actor.type === 'STAFF_USER' &&
        request.requestingOrgId === actor.organizationId) ||
      (actor.type === 'TECHNICIAN' &&
        request.technicianId === actor.technicianId);

    let address: string | undefined;
    if (canSeeAddress) {
      address = await this.encryption.decrypt(
        request.addressEncrypted as unknown as EnvelopeCiphertext,
      );
    }

    let etaMinutes: number | null = null;
    if (request.technicianId && request.status === HomeVisitStatus.EN_ROUTE) {
      const technician = await this.prisma.technician.findUnique({
        where: { id: request.technicianId },
      });
      etaMinutes = this.computeEtaMinutes(
        request,
        technician?.lastKnownLat,
        technician?.lastKnownLng,
      );
    }

    return {
      id: request.id,
      serviceType: request.serviceType,
      ultrasoundArea: request.ultrasoundArea,
      urgency: request.urgency,
      status: request.status,
      lat: request.lat,
      lng: request.lng,
      address,
      technicianId: request.technicianId,
      priceTier: request.priceTier,
      price: request.price,
      slaDeadline: request.slaDeadline,
      slaBreached: request.slaBreached,
      etaMinutes,
      resultsUploadedAt: request.resultsUploadedAt,
      rating: request.rating,
      ratingComment: request.ratingComment,
      cancelledAt: request.cancelledAt,
      cancelReason: request.cancelReason,
      createdAt: request.createdAt,
      updatedAt: request.updatedAt,
    };
  }
}
