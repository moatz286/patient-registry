import { Injectable, Logger } from '@nestjs/common';
import { HomeVisitRequest, Patient, Technician } from '@prisma/client';
import { FcmService } from './fcm/fcm.service';
import { AuditLogService } from '../audit/audit-log.service';

interface NotifyInput {
  fcmToken: string | null;
  title: string;
  body: string;
  data?: Record<string, string>;
  auditAction: string;
  auditActorType: 'PATIENT' | 'TECHNICIAN';
  auditActorId: string;
}

/** Single hub every dispatch-event notification funnels through, mirroring
 *  sudarad's NotificationsService.create() shape — one place that does the
 *  send + records it, called from domain services (HomeVisitDispatchService)
 *  on state transitions, never from controllers directly. Unlike sudarad's
 *  hub, this doesn't persist a separate in-app Notification row: there's no
 *  in-app notification list planned for sudacare-app/sudacare-technician
 *  yet (push is the only surface today), and AccessAuditLog already gives a
 *  durable record of what was sent — a dedicated Notification table can be
 *  added if/when an in-app list becomes a real requirement, not before.
 *  English-only today, matching this repo's other outbound text (OTP
 *  emails, etc.) — no i18n/locale field exists on Patient/Technician yet. */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly fcm: FcmService,
    private readonly auditLog: AuditLogService,
  ) {}

  private async notify(input: NotifyInput): Promise<void> {
    if (input.fcmToken) {
      await this.fcm.send({
        token: input.fcmToken,
        title: input.title,
        body: input.body,
        data: input.data,
      });
    }
    await this.auditLog.record({
      actorType: input.auditActorType,
      actorId: input.auditActorId,
      action: input.auditAction,
      outcome: 'ALLOW',
      metadata: { title: input.title },
    });
  }

  async sendHomeVisitOffered(
    technician: Technician,
    request: HomeVisitRequest,
  ) {
    await this.notify({
      fcmToken: technician.fcmToken,
      title: 'New home-visit request',
      body: `A ${request.urgency === 'EMERGENCY' ? 'emergency' : 'routine'} ${request.serviceType.toLowerCase().replace('_', ' ')} request is available near you.`,
      data: { type: 'HOME_VISIT_OFFERED', requestId: request.id },
      auditAction: 'HOME_VISIT_OFFERED_NOTIFIED',
      auditActorType: 'TECHNICIAN',
      auditActorId: technician.id,
    });
  }

  async sendHomeVisitMatched(
    patient: Patient,
    technician: Technician,
    requestId?: string,
  ) {
    await this.notify({
      fcmToken: patient.fcmToken,
      title: 'Technician assigned',
      body: `${technician.fullName} has been matched to your home-visit request.`,
      data: { type: 'HOME_VISIT_MATCHED', ...(requestId ? { requestId } : {}) },
      auditAction: 'HOME_VISIT_MATCHED_NOTIFIED',
      auditActorType: 'PATIENT',
      auditActorId: patient.id,
    });
  }

  async sendHomeVisitEnRoute(patient: Patient, requestId?: string) {
    await this.notify({
      fcmToken: patient.fcmToken,
      title: 'Technician is on the way',
      body: 'Your technician has started heading to your location.',
      data: {
        type: 'HOME_VISIT_EN_ROUTE',
        ...(requestId ? { requestId } : {}),
      },
      auditAction: 'HOME_VISIT_EN_ROUTE_NOTIFIED',
      auditActorType: 'PATIENT',
      auditActorId: patient.id,
    });
  }

  async sendHomeVisitResultsReady(patient: Patient, requestId?: string) {
    await this.notify({
      fcmToken: patient.fcmToken,
      title: 'Results ready',
      body: 'Your home-visit results have been uploaded.',
      data: {
        type: 'HOME_VISIT_RESULTS_READY',
        ...(requestId ? { requestId } : {}),
      },
      auditAction: 'HOME_VISIT_RESULTS_READY_NOTIFIED',
      auditActorType: 'PATIENT',
      auditActorId: patient.id,
    });
  }

  async sendHomeVisitUnmatched(patient: Patient) {
    await this.notify({
      fcmToken: patient.fcmToken,
      title: 'No technician available',
      body: 'We could not find an available technician for your request. Please try again or contact support.',
      data: { type: 'HOME_VISIT_UNMATCHED' },
      auditAction: 'HOME_VISIT_UNMATCHED_NOTIFIED',
      auditActorType: 'PATIENT',
      auditActorId: patient.id,
    });
  }

  async sendHomeVisitInProgress(patient: Patient, requestId: string) {
    await this.notify({
      fcmToken: patient.fcmToken,
      title: 'Technician has arrived',
      body: 'Your home visit has started.',
      data: { type: 'HOME_VISIT_IN_PROGRESS', requestId },
      auditAction: 'HOME_VISIT_IN_PROGRESS_NOTIFIED',
      auditActorType: 'PATIENT',
      auditActorId: patient.id,
    });
  }

  async sendHomeVisitCompleted(patient: Patient, requestId: string) {
    await this.notify({
      fcmToken: patient.fcmToken,
      title: 'Visit completed',
      body: 'Your home visit is complete. How was your technician? Tap to leave a rating.',
      data: { type: 'HOME_VISIT_COMPLETED', requestId },
      auditAction: 'HOME_VISIT_COMPLETED_NOTIFIED',
      auditActorType: 'PATIENT',
      auditActorId: patient.id,
    });
  }

  async sendHomeVisitCancelledToPatient(patient: Patient, requestId: string) {
    await this.notify({
      fcmToken: patient.fcmToken,
      title: 'Home visit cancelled',
      body: 'Your home-visit request was cancelled.',
      data: { type: 'HOME_VISIT_CANCELLED', requestId },
      auditAction: 'HOME_VISIT_CANCELLED_PATIENT_NOTIFIED',
      auditActorType: 'PATIENT',
      auditActorId: patient.id,
    });
  }

  async sendHomeVisitCancelledToTechnician(
    technician: Technician,
    requestId: string,
  ) {
    await this.notify({
      fcmToken: technician.fcmToken,
      title: 'Home visit cancelled',
      body: 'A visit assigned to you was cancelled.',
      data: { type: 'HOME_VISIT_CANCELLED', requestId },
      auditAction: 'HOME_VISIT_CANCELLED_TECHNICIAN_NOTIFIED',
      auditActorType: 'TECHNICIAN',
      auditActorId: technician.id,
    });
  }

  async sendTechnicianDocumentReviewed(
    technician: Technician,
    approved: boolean,
    reason?: string,
  ) {
    await this.notify({
      fcmToken: technician.fcmToken,
      title: approved ? 'Document approved' : 'Document rejected',
      body: approved
        ? 'One of your documents was approved.'
        : `One of your documents was rejected${reason ? `: ${reason}` : '.'} Please upload a new one.`,
      data: { type: 'TECHNICIAN_DOCUMENT_REVIEWED' },
      auditAction: 'TECHNICIAN_DOCUMENT_REVIEWED_NOTIFIED',
      auditActorType: 'TECHNICIAN',
      auditActorId: technician.id,
    });
  }

  async sendTechnicianActivated(technician: Technician) {
    await this.notify({
      fcmToken: technician.fcmToken,
      title: 'Account approved',
      body: 'All your documents are approved. You can now go available and receive job offers.',
      data: { type: 'TECHNICIAN_ACTIVATED' },
      auditAction: 'TECHNICIAN_ACTIVATED_NOTIFIED',
      auditActorType: 'TECHNICIAN',
      auditActorId: technician.id,
    });
  }

  async sendIdentityDocumentReviewed(
    patient: Patient,
    approved: boolean,
    reason?: string,
  ) {
    await this.notify({
      fcmToken: patient.fcmToken,
      title: approved ? 'Identity verified' : 'Identity document rejected',
      body: approved
        ? 'Your identity document was approved.'
        : `Your identity document was rejected${reason ? `: ${reason}` : '.'} Please upload a new one.`,
      data: { type: 'IDENTITY_DOCUMENT_REVIEWED' },
      auditAction: 'IDENTITY_DOCUMENT_REVIEWED_NOTIFIED',
      auditActorType: 'PATIENT',
      auditActorId: patient.id,
    });
  }

  // No admin/ops notification channel exists yet in this repo (no
  // dashboard, no on-call paging integration) — logged at warn level so
  // it's at least visible in Cloud Logging until one does. Not the same as
  // AccessAuditLog, which is a compliance trail, not an alerting path.
  logSlaBreach(request: HomeVisitRequest): void {
    this.logger.warn(
      `Home-visit request ${request.id} breached its SLA deadline (${request.slaDeadline.toISOString()})`,
    );
  }
}
