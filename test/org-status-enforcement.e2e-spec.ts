import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { generateKeyPairSync, randomUUID } from 'crypto';
import { buildTestApp } from './support/test-app';
import { createRegistryAdminAndToken } from './support/registry-admin';
import { signEdDsaJwt } from '../src/modules/common/crypto/eddsa-jwt.util';

/**
 * The one control explicitly required to be verified in code, not just
 * review: a PENDING_VERIFICATION or SUSPENDED organization must fail every
 * authenticated call — login, consent/verify, token-exchange, and a plain
 * ServiceCredential-authenticated endpoint — with no exceptions.
 */
describe('Org status enforcement (no exceptions)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await buildTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  function basicAuthHeader(clientId: string, clientSecret: string): string {
    return (
      'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
    );
  }

  async function signupOrg(suffix: string) {
    const password = 'correct horse battery staple';
    const res = await request(app.getHttpServer())
      .post('/orgs/signup')
      .send({
        name: `Test Org ${suffix}`,
        orgType: 'TELERADIOLOGY',
        contactName: 'Contact Person',
        contactPhone: '+10000000000',
        contactEmail: `contact-${suffix}@example.com`,
        proofOfLegitimacy: 'license-12345',
        staffPassword: password,
      })
      .expect(201);
    return {
      organizationId: res.body.organizationId,
      email: `contact-${suffix}@example.com`,
      password,
    };
  }

  it('rejects staff login for a PENDING_VERIFICATION org', async () => {
    const { email, password } = await signupOrg(`pending-${randomUUID()}`);

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password })
      .expect(403);
  });

  it('a SUSPENDED org fails consent/verify, token-exchange, and a service-credential endpoint — even with valid credentials and an active grant', async () => {
    const suffix = `suspend-${randomUUID()}`;
    // A real 11-digit national ID — random to keep each test run unique
    // against the persistent dev DB, same as the org suffix above.
    const nationalId = String(Math.floor(Math.random() * 1e11)).padStart(
      11,
      '0',
    );
    const { organizationId, email, password } = await signupOrg(suffix);
    const admin = await createRegistryAdminAndToken(app);

    // Approve so the org can actually get to a working state first — the
    // interesting assertion is what happens AFTER suspension, not before.
    await request(app.getHttpServer())
      .post(`/orgs/${organizationId}/approve`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(201);

    const loginRes = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password })
      .expect(201);
    const staffToken = loginRes.body.accessToken as string;

    const credRes = await request(app.getHttpServer())
      .post(`/orgs/${organizationId}/credentials`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        scope: ['CONSENT_VERIFY', 'PATIENT_LOOKUP', 'TOKEN_EXCHANGE'],
        label: 'test',
      })
      .expect(201);
    const { clientId, clientSecret } = credRes.body;

    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const kid = `kid-${randomUUID()}`;
    await request(app.getHttpServer())
      .post(`/orgs/${organizationId}/token-exchange-keys`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        kid,
        publicKey: publicKey
          .export({ type: 'spki', format: 'der' })
          .toString('base64'),
      })
      .expect(201);

    const patientRes = await request(app.getHttpServer())
      .post('/patients')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        nationalId,
        idType: 'NATIONAL_ID',
        name: 'Test Patient',
        dob: '1990-01-01',
        sex: 'MALE',
        phone: '+10000000001',
      })
      .expect(201);
    const patientId = patientRes.body.id as string;

    await request(app.getHttpServer())
      .post('/consent')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        patientId,
        granteeType: 'FACILITY',
        granteeId: organizationId,
        scope: 'IMAGING_READ',
      })
      .expect(201);

    const mintAssertion = () => {
      const nowSeconds = Math.floor(Date.now() / 1000);
      return signEdDsaJwt(
        {
          sub: `sudarad-user-${suffix}`,
          email: `staff-${suffix}@sudarad.example`,
          aud: 'patient-registry',
          iat: nowSeconds,
          exp: nowSeconds + 60,
          jti: randomUUID(),
        },
        kid,
        privateKey,
      );
    };

    // --- Sanity check: everything works while the org is ACTIVE ---
    const verifyAllowRes = await request(app.getHttpServer())
      .post('/consent/verify')
      .set('Authorization', basicAuthHeader(clientId, clientSecret))
      .send({ patientId, scope: 'IMAGING_READ' })
      .expect(201);
    expect(verifyAllowRes.body.allow).toBe(true);

    await request(app.getHttpServer())
      .post('/auth/token-exchange')
      .set('Authorization', basicAuthHeader(clientId, clientSecret))
      .send({ assertion: mintAssertion() })
      .expect(201);

    await request(app.getHttpServer())
      .get(`/patients/lookup?nationalId=${nationalId}`)
      .set('Authorization', basicAuthHeader(clientId, clientSecret))
      .expect(200);

    // --- Now suspend the org ---
    await request(app.getHttpServer())
      .post(`/orgs/${organizationId}/suspend`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: 'Compliance hold for testing' })
      .expect(201);

    // The ConsentGrant row is untouched (still active/unrevoked) — only the
    // organization's status changed. If enforcement were per-endpoint
    // instead of a single shared guard, this is exactly the kind of call
    // that could slip through.
    await request(app.getHttpServer())
      .post('/consent/verify')
      .set('Authorization', basicAuthHeader(clientId, clientSecret))
      .send({ patientId, scope: 'IMAGING_READ' })
      .expect(403);

    await request(app.getHttpServer())
      .post('/auth/token-exchange')
      .set('Authorization', basicAuthHeader(clientId, clientSecret))
      .send({ assertion: mintAssertion() })
      .expect(403);

    await request(app.getHttpServer())
      .get(`/patients/lookup?nationalId=${nationalId}`)
      .set('Authorization', basicAuthHeader(clientId, clientSecret))
      .expect(403);
  });
});
