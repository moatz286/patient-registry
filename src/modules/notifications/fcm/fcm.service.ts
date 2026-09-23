import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { initializeApp, getApps, App, cert } from 'firebase-admin/app';
import { getMessaging, Messaging } from 'firebase-admin/messaging';

export interface FcmPayload {
  token: string;
  title: string;
  body: string;
  data?: Record<string, string>;
}

/** Structurally mirrors sudarad's own FcmService (same env vars, same
 *  lazy-init-or-warn-and-noop shape) — kept as a separate implementation
 *  since this is a standalone deployment with no shared code path to the
 *  main sudarad repo (same rationale as EmailService alongside it). */
@Injectable()
export class FcmService implements OnModuleInit {
  private readonly logger = new Logger(FcmService.name);
  private messaging: Messaging | null = null;
  private app: App | null = null;

  constructor(private config: ConfigService) {}

  onModuleInit() {
    const projectId = this.config.get<string>('FCM_PROJECT_ID');
    const clientEmail = this.config.get<string>('FCM_CLIENT_EMAIL');
    const privateKey = this.config.get<string>('FCM_PRIVATE_KEY');

    if (!projectId || !clientEmail || !privateKey) {
      this.logger.warn(
        'FCM credentials not configured — push notifications disabled',
      );
      return;
    }

    const apps = getApps();
    this.app =
      apps.length > 0
        ? apps[0]
        : initializeApp({
            credential: cert({
              projectId,
              clientEmail,
              privateKey: privateKey.replace(/\\n/g, '\n'),
            }),
          });

    this.messaging = getMessaging(this.app);
    this.logger.log('FCM initialized');
  }

  async send(payload: FcmPayload): Promise<boolean> {
    if (!this.messaging) return false;

    try {
      await this.messaging.send({
        token: payload.token,
        notification: { title: payload.title, body: payload.body },
        data: payload.data ?? {},
        android: { priority: 'high', notification: { sound: 'default' } },
        apns: { payload: { aps: { sound: 'default' } } },
      });
      return true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`FCM send failed: ${message}`);
      return false;
    }
  }
}
