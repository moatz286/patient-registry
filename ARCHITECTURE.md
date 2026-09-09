# Patient Identity + Consent Registry — Architecture

Status: **living document, source of truth**. Update this file whenever the entity model, trust boundaries, or the token-exchange flow change — code should follow this doc, not the other way around.

This service is the identity and consent layer for a future national health platform (name TBD). It is consumed over the network by independent facility systems — starting with Sudarad (a teleradiology platform) — and depends on none of their code. Facility systems never see a patient's national ID or hold registry data directly; they hold an opaque `patientId` (UUID) and ask this service allow/deny questions about it.

## 1. Entity model

```mermaid
erDiagram
    Patient ||--o{ ConsentGrant : "has"
    Patient ||--o{ DuplicateCandidate : "flagged as A or B"
    Patient }o--o| Patient : "mergedInto"
    Organization ||--o{ StaffUser : "employs"
    Organization ||--o{ ServiceCredential : "owns"
    Organization ||--o{ OrgTokenExchangeKey : "registers"
    Organization ||--o{ ConsentGrant : "may be grantee (FACILITY)"
    StaffUser ||--o{ AccessAuditLog : "acts as"
    ServiceCredential ||--o{ AccessAuditLog : "acts as"
    Patient ||--o{ AccessAuditLog : "is subject of"

    Patient {
        uuid id PK
        string nationalIdHash UK "SHA-256, indexed"
        bytes nationalIdEncrypted "KMS envelope"
        enum idType "NATIONAL_ID | PASSPORT | GUARDIAN_ID"
        string guardianRelationship "nullable"
        string name
        date dob
        string sex
        bytes phoneEncrypted "KMS envelope"
        string phoneHash "admin/support lookup only, indexed, NOT unique"
        datetime phoneVerifiedAt "nullable"
        datetime createdAt
        uuid mergedIntoId FK "nullable, self-ref"
    }

    ConsentGrant {
        uuid id PK
        uuid patientId FK
        enum granteeType "FACILITY | PHYSICIAN | APPLICATION"
        string granteeId "Organization.id, physician id, or app id"
        string scope "open string, e.g. IMAGING_READ"
        datetime grantedAt
        datetime expiresAt "nullable"
        datetime revokedAt "nullable"
        enum grantedVia "PATIENT_APP | FACILITY_STAFF | BREAK_GLASS"
    }

    AccessAuditLog {
        uuid id PK
        datetime occurredAt
        enum actorType "STAFF_USER | SERVICE_CREDENTIAL | PATIENT | SYSTEM"
        string actorId "nullable"
        string organizationId "nullable"
        string action
        uuid targetPatientId FK "nullable"
        enum outcome "ALLOW | DENY | ERROR"
        json metadata "never contains raw nationalId/phone"
    }

    DuplicateCandidate {
        uuid id PK
        uuid patientAId FK
        uuid patientBId FK
        string matchReason
        enum status "PENDING | CONFIRMED_DUPLICATE | REJECTED"
        uuid reviewedById "nullable"
        datetime reviewedAt "nullable"
        datetime createdAt
    }

    Organization {
        uuid id PK
        string name
        enum orgType "TELERADIOLOGY | HOSPITAL | LAB | OTHER"
        enum status "PENDING_VERIFICATION | ACTIVE | REJECTED | SUSPENDED"
        string contactName
        string contactPhone
        string contactEmail
        string proofOfLegitimacy
        string statusReason "nullable, set on reject/suspend"
        datetime createdAt
    }

    StaffUser {
        uuid id PK
        uuid organizationId FK
        string email UK "globally unique — login is by email alone"
        string passwordHash "argon2, nullable for exchange-provisioned users"
        string externalSubject "nullable, set for token-exchange-provisioned users"
        string_array roles "validated against an orgType-scoped allow-list"
        boolean isActive
        boolean isRegistryAdmin "never settable via any API — gates Zone C only"
        datetime createdAt
    }

    ServiceCredential {
        uuid id PK
        uuid organizationId FK
        string clientId UK
        string clientSecretHash
        string_array scope "e.g. CONSENT_VERIFY, PATIENT_LOOKUP, TOKEN_EXCHANGE"
        datetime createdAt
        datetime lastUsedAt "nullable"
        datetime revokedAt "nullable"
    }

    OrgTokenExchangeKey {
        uuid id PK
        uuid organizationId FK
        string kid UK
        string publicKey "Ed25519, base64-encoded SPKI DER"
        datetime createdAt
        datetime revokedAt "nullable"
    }
```

### Design notes on departures from a literal schema reading

- **`StaffUser.roles` is a string array, not a Postgres enum.** The spec is explicit that role sets differ by `orgType` (a hospital's roles aren't a teleradiology platform's roles). A Postgres enum is a single global closed set; adding a role for one org type would force a migration that touches every org type. Instead, valid roles per `orgType` live in application config (a `Record<OrgType, string[]>` map), and DTOs validate against it. The same reasoning applies to `ConsentGrant.scope` — kept as an open string validated + hierarchy-resolved in app config (`FULL_RECORD` ⊇ `IMAGING_READ` ⊇ ...), so adding a scope is a config change, not a schema migration.
- **`mergedIntoId` instead of hard delete.** A merged-away `Patient` row is retained forever (`mergedIntoId` points at the surviving record). Every read path that resolves a `patientId` must follow this chain to the live record. `AccessAuditLog` and `ConsentGrant` rows referencing the merged-away id remain valid history — they are not rewritten.
- **`AccessAuditLog` has no application code path that updates or deletes rows**, and — more importantly — no database privilege to do so either (see §6). "Append-only" is enforced at the layer that can't be bypassed by a future engineer adding a service method.
- **`OrgTokenExchangeKey` is its own table**, not a column on `ServiceCredential` or `Organization`. Exchange-key rotation (an infra/crypto event on the connecting facility's side) and API-credential rotation (an operational event, e.g. a leaked secret) are unrelated lifecycles; coupling them would force rotating one every time the other rotates.
- **`nationalIdEncrypted` and `phoneEncrypted`** are both envelope-encrypted (§6) — the spec calls this out for the national ID; phone is added because it is equally sensitive PII. OTP login is keyed by **national ID**, not phone (`OtpRequest.patientId`, resolved via `nationalIdHash`) — the code is only ever sent to that patient's phone-on-file. `phoneHash` (SHA-256, like `nationalIdHash`) exists purely for admin/support lookup and is deliberately **not** unique — a guardian and their dependents can share one phone.
- **National ID format: 11 digits, accepted as either `xxxxxxxxxxx` or `xxx-xxxx-xxxx`.** Every entry point (`POST /patients`, `GET /patients/lookup`, `POST /otp/request`, `POST /otp/verify`) normalizes through `normalizeNationalId()` (strips non-digits, validates the 11-digit count) **before** the value ever reaches `sha256Hex` or the encryption service — hashing/encrypting the raw, as-typed string would make the same person hash to two different `nationalIdHash` values depending on which form was submitted, silently breaking uniqueness, lookup, and lockout keying. DTOs also validate the shape at the boundary (`@Matches`) for a clear 400 and API documentation, but `normalizeNationalId()` is the single authoritative place this is enforced — a new entry point must call it directly, not re-implement the regex.

## 2. Trust boundaries

Three concentric zones. Every request lands in exactly one.

```mermaid
flowchart TB
    subgraph Public["Zone A — Public, unauthenticated"]
        signup["POST /orgs/signup"]
        otpReq["POST /otp/request"]
        otpVer["POST /otp/verify"]
    end

    subgraph Facility["Zone B — Facility-authenticated (StaffUser JWT or ServiceCredential)"]
        direction TB
        orgGate["OrgStatusGuard: caller's Organization.status == ACTIVE?"]
        patients["/patients/*"]
        consent["/consent/*"]
        exchange["POST /auth/token-exchange"]
        creds["/orgs/:id/credentials/*"]
        orgGate --> patients
        orgGate --> consent
        orgGate --> exchange
        orgGate --> creds
    end

    subgraph Admin["Zone C — Registry-internal admin only"]
        review["GET /orgs?status=PENDING_VERIFICATION"]
        approve["POST /orgs/:id/approve"]
        reject["POST /orgs/:id/reject"]
        suspend["POST /orgs/:id/suspend"]
    end

    ExternalOrg["Connecting facility (e.g. Sudarad)"] -->|"staff JWT + ServiceCredential"| exchange
    ExternalOrg -->|"ServiceCredential only"| consent
```

Sudarad's own auth — its `UserRole` enum, its session JWTs signed with its own secret — never crosses into the registry. The only bridge between the two systems is the token-exchange assertion (§3), which is independently signed, independently short-lived, and independently revocable (revoking an `OrgTokenExchangeKey` cuts the bridge without touching Sudarad's session infrastructure at all).

Registry-issued staff JWTs are signed with a key the registry alone owns (`REGISTRY_JWT_SECRET`, or an asymmetric keypair — see open item in §7 on moving to RS256/EdDSA for the registry's own tokens too). This key is never shared with any connecting facility, by design — a facility cannot mint its own valid registry tokens even if it wanted to.

## 3. Token-exchange flow

Purpose: let an already-authenticated Sudarad staff member act against the registry without ever creating a separate registry password, while keeping Sudarad's session-signing secret and the registry's signing key fully isolated from each other.

### 3.1 Onboarding (one-time per organization, or on key rotation)

An org-admin `StaffUser` at Sudarad calls `POST /orgs/:id/token-exchange-keys` with a public key from a **new, purpose-built Ed25519 keypair** that Sudarad's infra generates and holds privately (this is not Sudarad's existing session-JWT secret — that stays entirely internal to Sudarad). The registry stores it in `OrgTokenExchangeKey`, versioned by `kid`. Old keys can be revoked independently without disturbing `ServiceCredential`s.

### 3.2 Per-request sequence

```mermaid
sequenceDiagram
    participant Staff as Sudarad staff (browser)
    participant Sudarad as Sudarad backend
    participant Registry as Registry: /auth/token-exchange
    participant DB as Registry DB

    Staff->>Sudarad: authenticated request (Sudarad session JWT)
    Sudarad->>Sudarad: mint assertion JWT (Ed25519, 60s TTL, own signing key)
    Sudarad->>Registry: POST /auth/token-exchange<br/>Basic: ServiceCredential (client_id/secret)<br/>Body: { assertion }
    Registry->>DB: ServiceCredential valid? unrevoked? scope=TOKEN_EXCHANGE?
    Registry->>DB: Organization.status == ACTIVE?
    Registry->>Registry: verify assertion signature against org's active OrgTokenExchangeKey (by kid)
    Registry->>DB: jti already consumed? (unique constraint insert)
    Registry->>DB: find-or-provision StaffUser by (organizationId, externalSubject=sub)
    Registry->>DB: write AccessAuditLog (ALLOW or DENY + reason)
    Registry-->>Sudarad: registry staff access token (10-15 min TTL)
    Sudarad->>Sudarad: use registry token for the current request only
```

### 3.3 Assertion JWT claims

| Claim | Value | Notes |
|---|---|---|
| `iss` | Sudarad's org identifier | must match the `ServiceCredential`'s organization |
| `sub` | Sudarad's internal user id for the staff member | opaque identifier, becomes `StaffUser.externalSubject` |
| `email` | staff member's email | copied to `StaffUser.email` on first provisioning only |
| `roleHint` | Sudarad's `UserRole` (e.g. `REGISTRAR`) | **advisory only** — used to pick a sane default registry role on first provisioning; never trusted as the final authorization decision |
| `aud` | `"patient-registry"` | |
| `iat` / `exp` | issue time / +60s | deliberately short — this token exists only to complete one exchange call |
| `jti` | random UUID | single-use, enforced by a unique constraint on a short-TTL used-jti table |
| `kid` | key id | selects which `OrgTokenExchangeKey` to verify against |

### 3.4 Verification order (registry side, fail-closed at every step)

1. `ServiceCredential` valid, unrevoked, scoped `TOKEN_EXCHANGE`.
2. `Organization.status == ACTIVE` — same check used everywhere else in the service (§5).
3. Assertion signature verifies against the org's **active** `OrgTokenExchangeKey` matching `kid`; `aud` and `exp` checked; `jti` not previously consumed.
4. `StaffUser` looked up by `(organizationId, externalSubject)`. If absent, **auto-provisioned** with the lowest-privilege default role for that `orgType` — auto-provisioning never grants an elevated role (`ADMIN`, `CONSENT_MANAGER`); escalating a role is always a separate, explicit action inside the registry by an org-admin.
5. Registry issues a staff access token (`sub=StaffUser.id`, `organizationId`, `roles`), 10–15 minute expiry, **no refresh token**. Sudarad re-exchanges whenever it needs another one — this bounds the blast radius of a leaked exchanged token to a few minutes, and means the registry never has to manage a long-lived session tied to a token it didn't fully control the issuance policy of.
6. Every exchange attempt — success or failure, and specifically why it failed — is written to `AccessAuditLog`.

### 3.5 Token lifetimes at a glance

| Token | Issued by | Lifetime | Refreshable? |
|---|---|---|---|
| Sudarad session JWT | Sudarad | Sudarad's own policy | Sudarad's own policy |
| Assertion JWT | Sudarad (new Ed25519 key) | 60 seconds | No — minted fresh per exchange |
| Registry staff access token | Registry | 10–15 minutes | No — re-exchange instead |
| Registry admin session (Zone C) | Registry | Registry's own staff-login policy, out of scope here | Standard refresh, registry-internal only |

## 4. Consent/verify — designed to be unbypassable and uncacheable

`POST /consent/verify` is the single most important endpoint in the system: every downstream service's access decision for patient data ultimately reduces to a call here (directly, or via an internal call that goes through the same code).

**Guarantees, and how each is actually enforced (not just stated):**

- **One canonical code path.** `ConsentVerificationService.verify()` is the only place consent logic is evaluated. The HTTP handler for `/consent/verify` calls it; so does any other internal check that needs to gate on consent (e.g. the elevated-detail path of `GET /patients/:id`). There is no second implementation to fall out of sync with the first.
- **No caching of the allow/deny decision, anywhere.** Not in Redis, not in an in-process map, not via HTTP caching (`Cache-Control: no-store` set on the response). A grant can be revoked at any instant via `DELETE /consent/:id`; the moment a decision is cached, there's a window where a revoked grant still reads as allowed. Every call re-reads the grant from the database, inside one transaction, every time.
- **Grant matching logic:** `(patientId, granteeType, granteeId, scope)` with `revokedAt IS NULL AND (expiresAt IS NULL OR expiresAt > now())`, plus a scope-hierarchy check from app config (e.g. `FULL_RECORD` subsumes `IMAGING_READ`, `LAB_READ`). Critically, when `granteeType == FACILITY`, the verify call also re-checks **live** that the grantee organization's `status == ACTIVE` — a grant from a since-suspended org stops being honored the instant the org is suspended, even though the `ConsentGrant` row itself is left untouched for audit history.
- **`OrgStatusGuard` runs globally**, before any handler, for every authenticated request — whether the caller authenticated as a `StaffUser` or a `ServiceCredential`. It is registered as an `APP_GUARD`, so a new endpoint cannot forget to apply it; there is no per-route opt-in to remember.
- **Denials are logged identically to allows** (outcome `DENY` vs `ALLOW`) in `AccessAuditLog`, including the reason category (no active grant / grant expired / grant revoked / grantee org not active) — but the reason returned to the caller over the API is deliberately generic (never "this patient exists but you're not allowed" vs "this patient doesn't exist," to avoid turning the endpoint into a patient-existence oracle).

### 4.1 `POST /consent/verify` shape (headline — full contract in the endpoint-contracts proposal)

Request:
```json
{
  "patientId": "uuid",
  "scope": "IMAGING_READ"
}
```
(`granteeType`/`granteeId` default to the authenticated caller's own identity — a `ServiceCredential` verifies consent for its own organization, a `StaffUser` for their own organization. A caller cannot ask "is Org X allowed" on Org X's behalf unless it *is* Org X.)

Response:
```json
{
  "allow": false,
  "checkedAt": "2026-09-05T12:00:00.000Z"
}
```
or, on allow:
```json
{
  "allow": true,
  "checkedAt": "2026-09-05T12:00:00.000Z",
  "consentGrantId": "uuid"
}
```
`Cache-Control: no-store` on every response.

## 5. Org lifecycle & status enforcement

```mermaid
stateDiagram-v2
    [*] --> PENDING_VERIFICATION: POST /orgs/signup
    PENDING_VERIFICATION --> ACTIVE: POST /orgs/:id/approve
    PENDING_VERIFICATION --> REJECTED: POST /orgs/:id/reject (reason required)
    ACTIVE --> SUSPENDED: POST /orgs/:id/suspend (reason required)
    SUSPENDED --> ACTIVE: POST /orgs/:id/approve
    REJECTED --> [*]
```

- On `signup`, an `Organization` and its first `StaffUser` (the signup contact) are created in `PENDING_VERIFICATION`. That `StaffUser` **cannot log in** until the org is approved — login itself is gated by the same `OrgStatusGuard`, not a separate check.
- On `approve`, the org becomes `ACTIVE` and its first `StaffUser` can log in. **No credential is auto-generated** — an org-admin must explicitly call `POST /orgs/:id/credentials` afterward.
- `OrgStatusGuard` is the single enforcement point, applied globally as an `APP_GUARD`, and is what makes it structurally impossible for a `PENDING_VERIFICATION`, `REJECTED`, or `SUSPENDED` org to succeed at *any* authenticated call — token-exchange, consent/verify, credential management, patient lookup — with no per-endpoint exceptions. This is validated directly by an integration test (§8) rather than left to code review.
- Every status transition (`approve`/`reject`/`suspend`) and every credential lifecycle event (create/rotate/revoke) is written to `AccessAuditLog` with which admin or `StaffUser` performed it.

## 6. Security posture

### 6.1 Envelope encryption (national ID, phone)

- A per-record data-encryption-key (DEK) is generated with `crypto.randomBytes(32)`, used once to encrypt the field with AES-256-GCM, then itself encrypted ("wrapped") by a Cloud KMS customer-managed key (CMEK). The stored column holds `{ kmsKeyVersion, wrappedDek, iv, authTag, ciphertext }` as a single JSON/bytea blob — never the CMEK itself, never a raw DEK at rest.
- The Cloud Run service account is granted **only** `roles/cloudkms.cryptoKeyEncrypterDecrypter` on the key — never `cryptoKeyAdmin`, never export access. Decrypting a value requires a live call to KMS; a stolen DB snapshot alone is not decryptable.
- This is on top of, not instead of, the database/cloud provider's own at-rest encryption — the point is that a compromise of the DB layer alone (a leaked snapshot, a misconfigured backup) is insufficient to recover the national ID.
- Decryption only happens inside the service layer gated by the elevated internal scope on `GET /patients/:id`; the masked default response never touches the decrypt path at all.

### 6.2 Immutable audit log

`AccessAuditLog` immutability is enforced at the database level, not just by omitting update/delete methods in application code: the migration that creates the table also revokes `UPDATE`/`DELETE` privileges on it from the application's DB role (and/or installs a trigger that raises on either operation). This means a future bug, a compromised app credential, or a careless `prisma.accessAuditLog.update(...)` call fails at the database, not just "isn't supposed to happen."

Every read of patient identity or consent — allowed or denied — and every credential/org lifecycle event is logged here, in UTC, with the acting `StaffUser` or `ServiceCredential` identified.

### 6.3 Rate limiting & lockout

`@nestjs/throttler` provides the sliding-window layer (mirroring Sudarad's `@Throttle()` pattern) on `/patients/lookup`, `/otp/request`, `/otp/verify`, and staff login. On top of that, OTP and national-ID lookup carry an explicit attempt/lockout counter (keyed by hash, never by raw value) independent of the throttle window, so a distributed attacker spread across the throttle window still can't brute-force a national ID or an OTP code.

### 6.4 No raw PII in logs

Enforced structurally, not just by convention: national ID and phone are only ever handled in their hashed or envelope-encrypted form outside of the single decrypt call site. Logger calls and the global exception filter never receive the raw DTO — request-body logging (where enabled at all) runs through a redaction step that strips known-sensitive field names before anything reaches `Logger`. `GET /patients/lookup` hashes its input before it ever reaches a query or a log line.

### 6.5 Service-to-service auth

`ServiceCredential` (client ID + secret, secret shown once and stored only as a hash thereafter) is the only way a facility's backend calls this API — this is not a public API surface. Every `ServiceCredential`-authenticated call is scope-checked (`CONSENT_VERIFY`, `PATIENT_LOOKUP`, `TOKEN_EXCHANGE`, etc.) in addition to the org-status check.

### 6.6 Phone-of-record verification (`POST /patients/verify-phone`)

Registration at a facility is trust-on-first-use for national ID: the first account created against a given national ID is treated as its owner, with nothing to cross-check against on a brand-new record. `verify-phone` closes the gap for every registration *after* the first: a facility about to create an account for a national ID that already has a record here can ask "does this candidate phone match the phone-of-record," and gets back `MATCH` / `MISMATCH` / `UNKNOWN` — never the phone itself, matching `GET /patients/lookup`'s masked view. `MISMATCH` is a real signal a facility should act on (e.g. Sudarad blocks account creation on it); `UNKNOWN` (no record yet, or a phone this registry never itself verified via `/otp/verify`) is not a denial — there is nothing trustworthy to compare against yet, so a facility falls back to its own trust-on-first-use for that case. Gated by its own scope (`PATIENT_PHONE_VERIFY`), separate from `PATIENT_LOOKUP`, since it answers a fundamentally different question (a boolean comparison, not "does this national ID exist") and a caller shouldn't get one capability by asking for the other.

### 6.7 Document-based identity verification (`IdentityDocument`, `/identity-documents`)

A stronger identity signal than either `phoneVerifiedAt` (proves phone possession) or the phone-of-record check in §6.6 (only ever narrows, never closes, the first-registration trust-on-first-use gap): a facility uploads an image/PDF of the patient's own identity document (`POST /patients/:id/identity-documents`, `STAFF_USER` only), and a registry admin reviews it (`POST /identity-documents/:id/approve|reject`, `@RegistryAdminOnly`). Approval is the only application path that sets `Patient.identityVerifiedAt` — never automatic, always a deliberate human review action.

- **The file itself never touches the database.** `IdentityDocument.storagePath` is an internal Cloud Storage object key; the bytes live in a private, uniform-bucket-level-access bucket (`main.tf`'s `google_storage_bucket.identity_documents_staging`/`_prod`, one per environment like the database — a staging test upload must never land in the same bucket as a real patient's document) with no public/`allUsers` binding at all.
- **Read access is a signed URL minted on demand** (`GET /identity-documents/:id/review-url`, 10-minute expiry) for one review action — never a permanent link, never embedded in a list response ahead of time.
- **A facility sees only its own uploads** for a patient (`listForPatient` scopes by `uploadedByOrgId` unless the caller is a registry admin) — this is a document a facility submitted on the patient's behalf, not something every participating facility should be able to browse.
- **Uploader/reviewer are plain id strings** (`uploadedByOrgId`/`uploadedByActorId`/`reviewedByStaffUserId`), not Prisma relations — same convention as `AccessAuditLog.actorId`, since this table's rows outlive any single actor and shouldn't carry a hard FK into `StaffUser`/`Organization`.
- **Out of scope for this pass, deliberately:** this does not yet change how `identityVerifiedAt` is *used* elsewhere (e.g. gating `FULL_RECORD` consent, or overriding a `PATIENT_PHONE_VERIFY` `MISMATCH`) — it only adds the capability and the data. Wiring it into existing policy decisions is a separate, follow-up product call.

### 6.8 UTC everywhere

All timestamps — `createdAt`, `grantedAt`, `occurredAt`, JWT `iat`/`exp` — are stored and compared in UTC.

## 7. Open items for future phases (explicitly out of scope now)

- **Sudarad-as-consumer migration.** Sudarad's existing `Patient` (1:1 with `User`, phone-keyed, login-only) and `PatientRelease` (per-study report-release consent) are a different, narrower concern than this registry's `Patient`/`ConsentGrant`. Mapping Sudarad's release-consent flow onto a `ConsentGrant` with scope `IMAGING_READ` (or similar), and Sudarad's patient OTP login onto this registry's `/otp/*`, is a deliberate future integration project — not touched by this task.
- **Multi-region / HA** for the registry's own database and KMS key.
- **Break-glass workflow detail** beyond the `grantedVia: BREAK_GLASS` enum value — who can invoke it, what additional audit/alerting fires, whether it requires a follow-up justification within N hours.
- **Registry's own staff JWT algorithm** — currently proposed as an HMAC secret (`REGISTRY_JWT_SECRET`), consistent with Sudarad's pattern; moving to an asymmetric keypair for the registry's own tokens (so a leaked read-replica credential can't be used to mint tokens) is worth revisiting once multiple registry API instances/regions exist.
