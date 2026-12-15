> Implementation update2026-12-04: this is the historical M0 design. Canonical runtime now lives in `apps/api/src/services/pos-setup/pos-setup.steps.ts`, `pos-device.ts`, the Admin pos-setup feature and Windows host. Local acceptance is recorded in `work/pos-onboarding-team/handoff.md`; release/hardware gates remain open in `docs/pos-device-operations.md`. Proposed features not present in those sources must not be described as delivered.

# POS onboarding — M0 architecture & contract (DESIGN-01)

Author: Claude Code · Date: 2026-12-04 · Milestone: M0 of `work/pos-onboarding-team/plan.md`
Status: **M0 contracts and pure policy helpers implemented; runtime integration remains proposed.** Every endpoint, table, and wire message below is a *proposal*. No runtime, schema, or payment behaviour changed while writing this document.
Canonical M0 contracts: `packages/types/src/domain/pos-onboarding.ts`; verification: `packages/types/test/pos-onboarding.test.ts`. API, persistence, UI and report transport are not implemented.

Implemented names: `PosSetupSession`, `PosSetupMutation`, `PosDeviceEnrollment`, `PosSetupEvidence`, `PosSetupRequirement`, `PosSetupReadiness`, `PosDeviceHealthSnapshot`, `PosCashierIssue`. Monitoring and wire interfaces in code blocks below are additional M1/M2 proposals, not alternative exported types. Implemented `PosServiceHealth` is a status union, not the proposed per-service object in §7. Evidence sources are exactly `SIGNED_DEVICE | SERVER | HUMAN_CONFIRMATION`; browser reports cannot enter the trusted evidence type.

Every evidence record binds to active `enrollmentId` AND `enrollmentGeneration`, target organization/register/device, and configuration fingerprint. Revoked or superseded enrollments cannot satisfy readiness. The latest eligible result wins; tied contradictory results fail closed. Freshness values below are design proposals; M1 must supply explicit server policy. No default freshness policy is embedded in the helper.

---

## 0. Decisions this spec fixes (M0 gate)

| # | Decision |
|---|---|
| A1 | **Device enrollment is provider-neutral and independent of payment.** Enrolling a cashier PC never touches `cardEnabled`, `cardProviderType`, `cardTerminalId` or `terminalBridgeUrl`. The existing ANDROID_PGW pairing is a separate, *optional* provider binding, offered only after the provider is explicitly set to ANDROID_PGW. |
| A2 | The flow covers both RETAIL and RESTAURANT registers. Restaurant + ANDROID_PGW card stays **excluded** until a separate reviewed backend change relaxes `eligibleRegister` (§12). |
| A3 | Each register has one device host (one resident agent). Enrollment credentials and PGW bridge credentials are separate key material with separate lifecycles. |
| A4 | The server-side setup session is the only source of wizard progress. Readiness is **re-derived from live entities and fresh evidence**; stored step status is not trusted for readiness. |
| A5 | READY (setup lifecycle) and live health (monitoring) are separate axes. Going offline never reverts a finalized READY setup. |
| A6 | Windows 11 x64 is the *candidate* baseline and is **not certified**. Windows 7 is excluded. Official PosAPI support, signing and hardware ownership are external gates (§11). |

## 1. Source evidence (current behaviour, verified 2026-12-04)

| Fact | Evidence |
|---|---|
| Pairing rejects non-RETAIL, non-APPROVED, inactive or deleted registers | `apps/api/src/services/pos-bridge-pairing.ts:56-66` (`eligibleRegister`) |
| Issuing a pairing code silently forces `cardEnabled=true`, `cardProviderType=ANDROID_PGW`, `cardTerminalId=null`, `terminalBridgeUrl=127.0.0.1:7420` | `pos-bridge-pairing.ts:95-103` |
| Re-issuing upserts the binding and invalidates the prior code. Codes have a 10-minute TTL | `pos-bridge-pairing.ts:78-93` |
| Heartbeat counts as fresh when under 150 s. Clock skew is limited to ±120 s, and `hasUnresolvedOperation` is required | `pos-bridge-pairing.ts:20`, `:268-270`, `:293` |
| Heartbeat is accepted only while the provider is ANDROID_PGW | `pos-bridge-pairing.ts:136`, `:247` |
| Bridge change is blocked by `activeCommandId` / `hasUnresolvedOperation` | `apps/api/src/services/pos-bridge-keys.ts:95-102` |
| Bridge secrets derive from `JWT_SECRET`. Prod/staging refuse the dev default or keys under 32 chars | `pos-bridge-keys.ts:24-35` |
| Client `bridgeVersion` defaults to `"1.0.0"` | `packages/pos-bridge/src/bridge-heartbeat.ts:25` |
| Admin "health" probes `${origin}/health` from the **admin's browser**, and PosAPI defaults to `http://localhost:7080` | `apps/admin/src/components/organisms/sections/pos/PosRegistersSection.tsx:85`, `:342` |
| Admin POS routes are role-only (ADMIN/SUPER_ADMIN) and not org-scoped | `apps/api/src/routes/operations/pos/_shared.ts:297-305` |
| Bridge routes: `GET/POST/DELETE /admin/pos-registers/:id/bridge`, `POST /pos/bridge/pair`, `POST /pos/bridge/heartbeat` | `apps/api/src/routes/operations/pos/bridge-pairing.routes.ts:44,57,73,87,101` |
| Models exist: `Branch` (no natural unique key), `PosRegister`, `PosBridgeBinding`. No setup-session or device model exists | `packages/database/prisma/schema.prisma:1174,1205,5109` |
| An idempotency-key precedent exists | `apps/api/src/routes/workforce/addons.routes.ts:191-237` |

The detailed findings F1–F9 are in `work/pos-onboarding-team/claude-review.md`.

---

## 2. Domain model (proposed)

```
Organization 1─* PosSetupSession *─1 PosRegister (nullable until step 2 creates/selects it)
PosRegister  1─0..1 PosDevice  (active enrollment; history kept in PosDeviceEnrollment)
PosRegister  1─0..1 PosBridgeBinding  (EXISTING, ANDROID_PGW only, unchanged)
PosDevice    1─* PosDeviceReport  (signed diagnostic envelopes, bounded retention)
PosRegister  1─* PosMonitorIssue  (deduplicated, with history)
```

- **PosDevice**: `id, organizationId, registerId, status(PENDING|ACTIVE|REVOKED|REPLACED), keyId, keyVersion, publicKey|secretHash, hostFingerprintHash, os{family,version,build,arch}, agentVersion, enrolledAt, enrolledBy, revokedAt, revokedBy, lastReportSeq, lastSeenAt`.
- An enrollment code is one-use, hashed at rest, has a TTL of ≤10 min, and is bound to `(organizationId, registerId, sessionId)`. Re-issuing it invalidates any unclaimed code. It never invalidates an ACTIVE device; replacing a device is a separate action (see "Replace" below).
- **Capabilities** are declared by the device and authorised by the server: `POSAPI_PROBE`, `PRINTER_SPOOLER`, `STARTUP_EVIDENCE`, `BROWSER_SESSION_OBSERVE`, `PGW_BRIDGE`. The server grants `PGW_BRIDGE` only when the register provider is ANDROID_PGW *and* a `PosBridgeBinding` exists. Its credential stays the existing bridge secret (A3).
- **Replace or revoke device**: this is refused while `PosBridgeBinding.activeCommandId` or `hasUnresolvedOperation` is set (it reuses `assertBridgeCanChange`). It never deletes the device's local journal or `terminal.lock`.

## 3. Seven-step flow

Order (corrected per F2): the provider choice precedes any PGW pairing.

| # | Step key | Applies | Required | Completes when (server-derived) | Side-effects allowed |
|---|---|---|---|---|---|
| 1 | `BUSINESS` | all | yes | mode ∈ {RETAIL, RESTAURANT}, and the selected services set is saved | Session fields only. A *feature change preview* is shown; vendor features change only on explicit confirm, which is audited |
| 2 | `REGISTER` | all | yes | register exists, `organizationId` = session org, `activationStatus=APPROVED`, `isActive`, mode matches step 1 | idempotent create/select of branch/register. Never approves a self-claimed PENDING register implicitly; approval is a separate explicit action with an audit entry |
| 3 | `SERVICES` | all | yes | the chosen service set and card provider (`NONE`/`MANUAL`/`MINU_AGENT`/`ANDROID_PGW`/…), QR, eBarimt on/off, and printer on/off are persisted **after explicit confirm showing the diff** | register payment fields change only here, never implicitly elsewhere |
| 4 | `DEVICE` | all | yes | `PosDevice.status=ACTIVE` for this register, and there is a fresh signed report showing `os`, `arch`, `agentVersion` = expected manifest, service running, and network OK. **4b** (only if provider=ANDROID_PGW and mode=RETAIL): existing PGW pairing is CONNECTED and fresh | enrollment code issue/claim. PGW code issue only through the existing endpoint, and only if the provider is *already* ANDROID_PGW (assert, do not set) |
| 5 | `INTEGRATIONS` | eBarimt or card/QR selected | conditional | eBarimt: a device-signed PosAPI `/rest/info` whose POS no and TIN exactly match the register/org. If taxpayer approval is pending ⇒ `WAITING_USER` (never READY). Card/QR: provider-specific read-only health with no charge | provider credentials are stored via existing secure paths and are never put in the session |
| 6 | `SALES_PREPARATION` | all | yes | RETAIL: ≥1 sellable product with a price (the barcode and stock rule is TBD in PREP-01). RESTAURANT: ≥1 menu category with ≥1 sellable item, ≥1 table **or** explicit takeaway-only, ≥1 cashier-role user. Kitchen routing is optional and shows a warning | links to existing editors with return context. Editors are not embedded or copied |
| 7 | `VERIFICATION` | all | yes (printer may be explicitly `SKIPPED` only if step 3 said "no printer") | printer configured (58/80 mm), physical test print attested by the operator, startup/reboot evidence observed after the installed version, every required evidence item fresh (§5), then explicit `finalize` | the session moves to READY |

Step states: `NOT_STARTED | IN_PROGRESS | WAITING_USER | FAILED | COMPLETED | SKIPPED | NEEDS_RECHECK`.
`SKIPPED` is allowed only for optional steps. Changes to upstream configuration require dependent steps to be rechecked.

## 4. Setup session

### 4.1 Lifecycle (canonical implemented contract)

- `DRAFT → IN_PROGRESS | CANCELLED`.
- `IN_PROGRESS → WAITING_USER | BLOCKED | READY | CANCELLED`.
- `WAITING_USER` and `BLOCKED → IN_PROGRESS | CANCELLED`.
- `READY → IN_PROGRESS` for explicit configuration revalidation.
- `CANCELLED` is terminal. Cancellation deletes no branch, register, device or payment journal.
- `READY` is the finalized setup state; there is no separate `COMPLETED` session state. Step states still use `COMPLETED`. Losing a heartbeat does not undo historical READY.
- `canTransitionPosSetup` validates only lifecycle edges. The server must additionally call `canFinalizePosSetup` with server-derived required steps and verified readiness before transition to READY. These pure helpers do not perform authentication or database writes.
- Proposed concurrency: at most one unfinished session per register, enforced by the future persistence layer. READY sessions can reopen only through guarded revalidation; new-session creation must account for this existing session.

### 4.2 Revision / CAS
- `revision: int` increments on every write. Every mutating request carries `expectedRevision`.
- A mismatch returns `409 SESSION_REVISION_CONFLICT` with `{ currentRevision, session }`. There is no blind overwrite and no server-side merge. The client reloads.

### 4.3 Idempotency
- Every create or external-effect operation (`createBranch`, `createRegister`, `issueEnrollmentCode`, `issuePgwPairing`, `confirmPaymentConfig`, `requestTestPrint`, `finalize`) requires an `Idempotency-Key` header (UUIDv4).
- Scope: `(organizationId, sessionId, operation, key)`. The server stores `requestFingerprint = sha256(canonical JSON body)` and the result entity IDs.
- Same key and same fingerprint: return the stored result (200, `idempotentReplay: true`).
- Same key with a different fingerprint: `422 IDEMPOTENCY_KEY_REUSED`.
- Before creating, the step reads the session's stored `entityRefs`. If an entity already exists, it is returned, which covers a lost key after a refresh.
- `P2002` on the register `(organizationId, branchId, name)` returns the existing register **only if** `entityRefs` shows this session created it. Otherwise the request fails with `409 REGISTER_NAME_TAKEN`.
- Retention: 7 days.
- Code-returning operations (enrollment/PGW code) do **not** replay the plaintext code. A replay returns `{ issuedAt, expiresAt, codeAvailable: false }`, and a new code needs a new key.

### 4.4 Organization ownership
- The routes are nested under `/admin/partners/:organizationId/pos-setup/...`. The session's `organizationId` is immutable.
- Every referenced `branchId`, `registerId`, `deviceId`, `bindingId` and `reportId` is loaded server-side and must have `organizationId === session.organizationId`. On failure the server returns `404 NOT_FOUND`, not 403, so existence is not leaked.
- Device reports are bound to `deviceId → registerId → organizationId` by key, never by request body fields.
- Role matrix (initial): ADMIN and SUPER_ADMIN may do everything. Sales representatives: TBD (open question). Separate permissions: `pos_setup.edit`, `pos_setup.issue_device_code`, `pos_setup.issue_pgw_code`, `pos_setup.revoke_device`, `pos_setup.finalize`.
- Audit: every mutation writes `{actorId, organizationId, sessionId, registerId?, operation, revisionBefore/After, idempotencyKey}`. Audit entries never contain codes, secrets or credentials.

### 4.5 Never stored in session
Pairing or enrollment codes, secrets, provider passwords/tokens, PAN/CVV, raw journal content and receipt bodies are never stored. The session holds **IDs, enums, timestamps and evidence references only**.

## 5. Evidence

### 5.1 Envelope (device → server, signed)

```ts
interface PosDeviceReportEnvelope {
  schemaVersion: 1;
  reportId: string;          // UUID, unique per device
  sequence: number;          // strictly increasing per device
  deviceId: string; keyId: string; keyVersion: number;
  registerId: string;        // must equal the server binding; never trusted alone
  observedAt: string;        // device clock, ISO
  bootId: string;            // changes on every OS boot (startup/reboot evidence)
  agentVersion: string;      // real build version; "1.0.0" default rejected for readiness
  configFingerprint: string; // sha256 of the effective non-secret config
  os: { family: "windows"; version: string; build: string; arch: "x64" | "arm64" | "x86" };
  checks: PosDeviceCheck[];  // bounded: ≤32 entries, total body ≤16 KB
  signature: string;         // HMAC/Ed25519 over canonical body (alg fixed per keyVersion)
}
interface PosDeviceCheck {
  kind: "AGENT" | "STARTUP" | "POSAPI" | "PRINTER" | "NETWORK" | "BROWSER_SESSION" | "PGW";
  status: PosHealthStatus;
  code?: string;              // machine code, e.g. POSAPI_TLS_ERROR
  facts?: Record<string, string | number | boolean>; // redacted, allow-listed keys
  observedAt: string;
}
```

The server sets `receivedAt` and rejects the report when any of these hold:
- the signature is bad, or the key is revoked or replaced
- `|observedAt − receivedAt| > 120 s` (stored as a `CLOCK_SKEW` issue, not as evidence)
- `sequence ≤ lastReportSeq`, or the `reportId` is a duplicate (replay)
- the `registerId` does not match the binding
- the body exceeds 16 KB

Facts are filtered by an allow-list per `kind`. Unknown keys are dropped, never stored.

### 5.2 Evidence reference (what steps store)

```ts
interface PosEvidenceRef {
  kind: "DEVICE_ENROLLED" | "DEVICE_REPORT" | "POSAPI_INFO" | "MERCHANT_MATCH" | "PGW_CONNECTED"
      | "PAYMENT_PROVIDER_HEALTH" | "PRINTER_CONFIG" | "PRINTER_PHYSICAL" | "STARTUP_REBOOT" | "SALES_PREP";
  source: "SIGNED_DEVICE" | "SERVER" | "HUMAN_CONFIRMATION"; // browser reports excluded
  targetRef: { organizationId: string; registerId: string; deviceId?: string };
  reportId?: string;
  observedAt: string; receivedAt: string;
  agentVersion?: string; configFingerprint?: string;
  attestedBy?: string; // OPERATOR_ATTESTED only
}
```

### 5.3 Validity rules for READY / finalize

| Evidence | Accepted source | Max age at finalize | Also must match |
|---|---|---|---|
| Device online | DEVICE_SIGNED | 150 s (aligned with the existing PGW freshness window) | current `deviceId`/keyVersion |
| Agent version / install | DEVICE_SIGNED | 150 s | version = published manifest version for this channel |
| Startup/reboot survived | DEVICE_SIGNED (`STARTUP` with a `bootId` change after install) | the session's lifetime | same `agentVersion` |
| PosAPI info and POS/TIN match | DEVICE_SIGNED | 10 min | register `ebarimtPosNo` and org TIN exactly, plus `configFingerprint` |
| PGW connected (4b) | SERVER_RECORD of the existing binding | 150 s | `hasUnresolvedOperation=false` |
| Payment provider health | SERVER_RECORD / DEVICE_SIGNED | 10 min | provider = the register's current provider |
| Printer config | DEVICE_SIGNED | 10 min | `configFingerprint` |
| Printer physical print | OPERATOR_ATTESTED, linked to a DEVICE_SIGNED job-accepted check | 24 h | same printer id and `configFingerprint` |
| Sales prep | SERVER_RECORD (live counts) | computed at finalize | — |

`BROWSER_REPORTED` evidence is displayed with a label and never satisfies a required row. Probes from the admin's own localhost (`PosRegistersSection.tsx:342`) are **not evidence** for any register. If the `configFingerprint` or the register payment fields change after the evidence was observed, the evidence becomes `NEEDS_RECHECK`.

## 6. Lifecycle vs live health

| Axis | Values | Source | Changes when |
|---|---|---|---|
| Setup lifecycle | session status (§4.1), per-step state | session + finalize | user actions, revalidation before READY |
| Live health | `PosHealthStatus` per service | latest valid reports + server records | every report and staleness tick |

- A READY register that goes OFFLINE shows `setup: READY`, `health: OFFLINE`. Nothing reverts.
- Health never upgrades from stale data. Once the freshness window expires, a service becomes `UNKNOWN`, or the device becomes `OFFLINE` when its heartbeat is missing.
- When the device has no capability to observe a service (for example, browser crash without `BROWSER_SESSION_OBSERVE`), that service is `UNKNOWN`, not HEALTHY.

## 7. Monitoring schema

```ts
type PosHealthStatus = "HEALTHY" | "ATTENTION" | "ERROR" | "OFFLINE" | "UNKNOWN" | "NOT_CONFIGURED" | "NOT_APPLICABLE";
type PosMonitorService = "DEVICE" | "BROWSER_APP" | "POSAPI" | "EBARIMT" | "CARD" | "QR" | "PRINTER" | "SALES_PREP";
type PosIssueSeverity = "INFO" | "WARNING" | "ERROR" | "CRITICAL";

interface PosServiceHealth {
  service: PosMonitorService; status: PosHealthStatus;
  observedAt: string | null; source: PosEvidenceRef["source"] | null;
  code?: string; message?: string;  // message in Mongolian for UI
}

interface PosMonitorIssue {
  id: string; organizationId: string; registerId: string; deviceId?: string;
  service: PosMonitorService; code: string;          // e.g. HEARTBEAT_STALE, CLOCK_SKEW, VERSION_MISMATCH,
                                                      // POSAPI_TLS_ERROR, MERCHANT_MISMATCH, PRINTER_ERROR,
                                                      // EBARIMT_BACKLOG, PAYMENT_UNRESOLVED
  severity: PosIssueSeverity;
  status: "OPEN" | "RESOLVED" | "SUPPRESSED";
  dedupKey: string;            // `${registerId}:${service}:${code}`
  groupKey?: string;           // e.g. network-cause grouping across registers
  firstSeenAt: string; lastSeenAt: string; occurrences: number;
  resolvedAt?: string; correlationId: string; nextAction: string;
  evidenceReportId?: string;
}

interface PosRegisterMonitorRow {
  organizationId: string; organizationName: string; branchId: string; branchName: string;
  registerId: string; registerName: string; mode: "RETAIL" | "RESTAURANT";
  setupStatus: PosSetupSessionStatus | "NONE"; deviceStatus: PosHealthStatus;
  lastSeenAt: string | null; agentVersion: string | null;
  services: PosServiceHealth[]; unresolvedPaymentCount: number;
  highestOpenIssue?: Pick<PosMonitorIssue, "id" | "code" | "severity" | "lastSeenAt">;
}
```

Rules:
- **Dedup.** At most one OPEN issue exists per `dedupKey`. Each recurrence bumps `lastSeenAt` and `occurrences`.
- **Resolution.** An issue resolves after 2 consecutive healthy observations, then emits a recovery event.
- **Noise control.** OFFLINE alerts wait for a 5-minute quiet period. When ≥3 registers in one branch go offline inside that window, they are grouped under one `groupKey` alert.
- **Retention.** Proposals for MON-01 to confirm: reports are kept 14 days raw, issues 180 days.
- **Notifications.** Only new ERROR/CRITICAL issues and recovery events trigger notifications. The channel is decided later.
- **Payment counts.** `unresolvedPaymentCount` is read from existing payment-recovery state. Monitoring never triggers a charge or tax issuance.

## 8. API contracts — **PROPOSED, NOT IMPLEMENTED**

Base: `/api/admin/partners/:organizationId/pos-setup`. Auth: admin session plus permission (§4.4). All mutations need `expectedRevision`, and the ones marked † also need `Idempotency-Key`.

| Method & path | Request | Response |
|---|---|---|
| `GET /sessions?registerId=&status=` | — | `{ sessions: PosSetupSessionSummary[] }` |
| `POST /sessions` † | `{ kind: "NEW"\|"RECONFIGURE", registerId?: string }` | `201 { session }` · `409 ACTIVE_SESSION_EXISTS { sessionId }` |
| `GET /sessions/:sid` | — | `{ session: PosSetupSession, readiness: PosReadinessSummary }` |
| `PATCH /sessions/:sid/steps/:stepKey` | `{ expectedRevision, input: StepInput<stepKey> }` | `{ session }` · `409 SESSION_REVISION_CONFLICT` · `422 VALIDATION` |
| `POST /sessions/:sid/branch` † | `{ expectedRevision, name, address? } \| { expectedRevision, branchId }` | `{ session, branchId, idempotentReplay }` |
| `POST /sessions/:sid/register` † | `{ expectedRevision, branchId, name, mode } \| { expectedRevision, registerId }` | `{ session, registerId, idempotentReplay }` · `409 REGISTER_NAME_TAKEN` · `409 REGISTER_PENDING_APPROVAL` |
| `POST /sessions/:sid/payment-config/preview` | `{ expectedRevision, desired: PaymentConfigInput }` | `{ diff: FieldDiff[], diffHash, blocked?: "UNRESOLVED_PAYMENT" }` |
| `POST /sessions/:sid/payment-config/confirm` † | `{ expectedRevision, desired, diffHash }` | `{ session }` · `409 DIFF_CHANGED` · `423 UNRESOLVED_PAYMENT` |
| `POST /sessions/:sid/device/enrollment-code` † | `{ expectedRevision }` | `{ code, expiresAt }`. The code is returned **once** and never logged or stored in plain text |
| `DELETE /sessions/:sid/device/:deviceId` † | `{ expectedRevision, reason }` | `{ session }` · `423 UNRESOLVED_PAYMENT` |
| `POST /sessions/:sid/pgw/pairing-code` † | `{ expectedRevision }` | delegates to the existing issue flow **after** asserting provider=ANDROID_PGW and mode=RETAIL · `409 PROVIDER_NOT_PGW` · `422 MODE_NOT_SUPPORTED` |
| `POST /sessions/:sid/printer/test` † | `{ expectedRevision, printerId }` | `{ commandId }`. The device executes it and the result arrives by report |
| `POST /sessions/:sid/printer/attest` † | `{ expectedRevision, printerId, commandId, printed: boolean }` | `{ session }` |
| `POST /sessions/:sid/finalize` † | `{ expectedRevision }` | `{ session }` · `409 EVIDENCE_STALE { items }` · `409 STEP_INCOMPLETE { steps }` |
| `POST /sessions/:sid/cancel` | `{ expectedRevision, reason }` | `{ session }` (no entity deletion) |

Note on the PGW delegation: the current `issueBridgePairing` *writes* the provider fields (`pos-bridge-pairing.ts:95-103`). The wizard path needs a variant that asserts these fields instead (or a no-op write after the assertion). That variant belongs to API-01/PAY-01 and must keep the legacy endpoint's behaviour unchanged for existing callers.

Device side, unauthenticated except for the code or signature:

| Method & path | Request | Response |
|---|---|---|
| `POST /api/pos/devices/enroll` | `{ code, hostFingerprintHash, os, agentVersion, publicKey? }` | `{ deviceId, keyId, keyVersion, secret?, reportIntervalSec: 60 }` · `410 CODE_EXPIRED_OR_USED` · rate-limited |
| `POST /api/pos/devices/report` | `PosDeviceReportEnvelope` | `202 { accepted: true, nextSequenceMin }` · `401 BAD_SIGNATURE` · `409 REPLAY` · `422 CLOCK_SKEW` |

Monitoring (read-only, org-filtered by permission):
- `GET /api/admin/pos-monitor/registers?organizationId=&region=&mode=&provider=&severity=&status=&cursor=` returns `{ rows: PosRegisterMonitorRow[], nextCursor }`
- `GET /api/admin/pos-monitor/registers/:registerId` returns `{ row, setup, services, issues: PosMonitorIssue[], device }`

The existing `/admin/pos-registers/:id/bridge` and `/pos/bridge/*` routes stay unchanged and backward compatible (DEVICE-01 must keep the existing PGW bridge working without re-pairing).

## 9. Keys and credentials
- The enrollment key is per device and independently revocable/rotatable via `keyVersion`. It should **not** be derived from `JWT_SECRET`. Recommendation: Ed25519 per device, with the private key kept on the device, or HMAC derived from a dedicated `POS_DEVICE_ROOT_KEY`. This needs a security owner decision.
- The PGW bridge secret stays derived from `JWT_SECRET` for now (D11). Migrating it is a separate design that must preserve pending payments and journals. M0 does not rotate anything.
- Rotation of either key is blocked while an unresolved payment exists.

## 10. Supported device matrix

| Platform | Status | Notes |
|---|---|---|
| Windows 11 x64 | **Candidate baseline, not certified** | Requires a signed artifact plus a real install/reboot pilot (M2) |
| Windows 10 x64 (22H2) | Not supported by default | Only by explicit compatibility decision. It is out of Microsoft mainstream support |
| Windows 11 ARM64 | Not supported | Serial/COM and driver availability unknown |
| Windows 7 / 8.x | **Excluded** | Outside the default installer and the pilot. The legacy runtime is not carried forward |
| macOS / Linux / Android cashier PC | Not in scope | The PAX A35 remains a *payment terminal*, not a device host |
| PosAPI on any OS | **Unverified** | Supported OS, silent install and offline redistribution must be confirmed by the official source |

## 11. External gates (owner required, not resolved by M0)

| Gate | Blocks | Owner | Until resolved |
|---|---|---|---|
| Official PosAPI support matrix, silent/offline install, updater behaviour | M2 auto-install of PosAPI, M3 eBarimt step | integration lead | The UI shows "PosAPI is installed by the operator per official instructions". The step only *detects* PosAPI |
| Code-signing certificate, build host (Windows CI), artifact hosting, SHA-256 and version manifest | M2 Device step download | release lead | The Device step says "installer not available — operator delivers the package". There are no dead links |
| Pilot hardware inventory (PC, printer, PGW terminal), one store and one restaurant | M3 pilot | hardware owner / PM | Nothing is labelled "certified" |
| Device key root and rotation design | M2 enrollment | security owner | Enrollment is implemented only behind a feature flag |
| Taxpayer / e-invoice approval | step 5 READY | human operator | `WAITING_USER`. The approval is never automated |

## 12. MVP exclusions (explicit)
- Restaurant + ANDROID_PGW card bridge. The pairing endpoint returns `MODE_NOT_SUPPORTED`.
- Remote restart, update, rollback, or any state-changing remote action. Monitoring is read-only. The printer test command is the only device command.
- Automatic PosAPI installation and silent switches.
- Any automated taxpayer, e-invoice or operator consent.
- Synthetic charges, test tax receipts and refunds during health checks.
- Exposing ports 7080/7420 to the internet. Admin never calls a cashier's localhost.
- Migrating existing PGW bindings to the new enrollment, and rotating `JWT_SECRET`.
- Windows 7/8, Windows 11 ARM64 and non-Windows hosts.
- Copying or embedding the catalog, menu or table editors. The flow links to the existing ones.
- Notification channel selection (only issue and recovery events are produced).

## 13. Acceptance checklist

M0 (this document):
- [x] Canonical M0 types and pure policies implemented; additional transport/API schemas explicitly remain proposals.
- [ ] Codex/PM sign off on A1–A6, the §4.1 concurrency rule and the §5.3 freshness values.
- [ ] Owners are named for each §11 gate.

M1/M2 tests derived from this spec:
- [ ] A double-submit or timeout retry on branch, register and enrollment-code creates exactly one entity. Reusing a key with a different body returns 422.
- [ ] Two admins editing one session: the second write gets `409 SESSION_REVISION_CONFLICT` and nothing is lost.
- [ ] A session for org A that references an org B branch/register/device/report returns 404, and nothing changes.
- [ ] Device enrollment on MINU_AGENT, MANUAL, no-card, or RESTAURANT registers leaves every register payment field byte-identical.
- [ ] A PGW pairing code on a non-PGW register returns `409 PROVIDER_NOT_PGW` and leaves the register unchanged.
- [ ] Payment config confirm returns `423` while an unresolved payment exists. Device revoke behaves the same.
- [ ] A self-claimed PENDING register is never approved implicitly by any step.
- [ ] Replayed, out-of-sequence, wrong-device, clock-skewed (>120 s) or oversized reports are rejected and never become evidence.
- [ ] Evidence that is BROWSER_REPORTED, or comes from the admin's localhost, never satisfies a required item.
- [ ] Finalize with any stale or mismatched (`configFingerprint`/version) evidence returns `409 EVIDENCE_STALE`.
- [ ] eBarimt approval pending ⇒ `WAITING_USER`, never READY.
- [ ] A completed register going offline shows `READY` with OFFLINE status, and recovery resolves the issue.
- [ ] A network outage across ≥3 registers in one branch produces one grouped alert.
- [ ] Cancel deletes no branch, register, device, binding, journal, sale or shift.
- [ ] Logs, reports and bundles contain no codes, secrets, tokens, PAN/CVV or raw journals.
- [ ] Existing PGW-paired registers keep heartbeating and paying with no re-pair after the M2 deploy.
- [ ] Reports label each claim by its source: source review, local tests, cloud deploy, or real installed device.

## 14. Open decisions
1. The role matrix beyond ADMIN/SUPER_ADMIN (sales representatives?).
2. The retail minimum for barcodes and stock (PREP-01).
3. Telemetry retention and alert thresholds (the §7 values are proposals).
4. The device key algorithm: HMAC with a dedicated root, or Ed25519 per device (recommended).
5. Whether Windows 10 22H2 gets a compatibility exception for pilot partners.


## 15. Review and local verification — 2026-12-04

Codex reconciled this Claude-authored draft with the shared contract. PM review identified stale evidence surviving device re-enrollment; the implementation now binds evidence to enrollment identity and generation. Required-step completion and lifecycle are separate gates from evidence freshness. Unit tests cover scope isolation, stale/future/config-mismatched evidence, latest failures, conflicting observations, source restrictions, revoked/replaced enrollment, required steps, CAS conflicts and committed retries. These checks establish pure policy behavior only; authentication, transactions, replay storage and real hardware remain future integration checks.
