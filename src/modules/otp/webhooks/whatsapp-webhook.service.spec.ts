import * as crypto from 'crypto';
import { WhatsappWebhookService } from './whatsapp-webhook.service';

describe('WhatsappWebhookService', () => {
  const buildService = (env: Record<string, string | undefined> = {}) => {
    const config = { get: jest.fn((key: string) => env[key]) };
    return new WhatsappWebhookService(config as any);
  };

  describe('isValidVerifyToken', () => {
    it('accepts a matching subscribe request', () => {
      const service = buildService({
        WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'secret-token',
      });
      expect(service.isValidVerifyToken('subscribe', 'secret-token')).toBe(
        true,
      );
    });

    it('rejects a mismatched token', () => {
      const service = buildService({
        WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'secret-token',
      });
      expect(service.isValidVerifyToken('subscribe', 'wrong-token')).toBe(
        false,
      );
    });

    it('rejects a mode other than subscribe', () => {
      const service = buildService({
        WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'secret-token',
      });
      expect(service.isValidVerifyToken('unsubscribe', 'secret-token')).toBe(
        false,
      );
    });

    it('fails closed when no verify token is configured', () => {
      const service = buildService({});
      expect(service.isValidVerifyToken('subscribe', 'anything')).toBe(false);
    });
  });

  describe('isValidSignature', () => {
    const appSecret = 'app-secret-value';
    const sign = (body: Buffer) =>
      'sha256=' +
      crypto.createHmac('sha256', appSecret).update(body).digest('hex');

    it('accepts a correctly signed payload', () => {
      const service = buildService({ WHATSAPP_APP_SECRET: appSecret });
      const body = Buffer.from(JSON.stringify({ hello: 'world' }));
      expect(service.isValidSignature(body, sign(body))).toBe(true);
    });

    it('rejects a payload signed with the wrong secret', () => {
      const service = buildService({ WHATSAPP_APP_SECRET: appSecret });
      const body = Buffer.from(JSON.stringify({ hello: 'world' }));
      const wrongSignature =
        'sha256=' +
        crypto
          .createHmac('sha256', 'not-the-secret')
          .update(body)
          .digest('hex');
      expect(service.isValidSignature(body, wrongSignature)).toBe(false);
    });

    it('rejects a missing signature header', () => {
      const service = buildService({ WHATSAPP_APP_SECRET: appSecret });
      expect(service.isValidSignature(Buffer.from('{}'), undefined)).toBe(
        false,
      );
    });

    it('rejects a missing raw body', () => {
      const service = buildService({ WHATSAPP_APP_SECRET: appSecret });
      expect(service.isValidSignature(undefined, 'sha256=whatever')).toBe(
        false,
      );
    });

    it('fails closed when no app secret is configured', () => {
      const service = buildService({});
      const body = Buffer.from('{}');
      expect(service.isValidSignature(body, sign(body))).toBe(false);
    });
  });
});
