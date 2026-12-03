# СӨХ mini app

## Entry points

- Resident web: `/soh`
- Association management: `/soh/manage`
- Flutter: `/mini-apps/soh` (MGL Apps → СӨХ)
- API: `/api/soh`

The web UI lives in `apps/web/src/features/soh`. Keep the API contract and authentication flows intact when refining the design. Flutter uses the existing authenticated Dio client; web uses the existing MGL AuthProvider. No app token is passed to a WebView.

## Operation

1. An authenticated owner registers a new association (name, unique organization registration number, phone, address). Registration never attaches the applicant to an existing organization by its registration number.
2. The owner registers households, their monthly fees and contact names. Each household receives a single-use, hashed invitation valid for seven days. A registered resident binds their account using that invitation, not by matching a phone number.
3. Before viewing bills or joining a household, residents must verify a real email using a six-digit code. Codes expire after ten minutes, allow five failed attempts and can be resent after one minute. Verified email is saved to the shared user profile. Changing the email elsewhere invalidates SOH email access until verified again.
4. The owner can issue monthly charges manually or enable automatic monthly billing. Billing, reminder and due days must be ordered and between 1 and 28. The schedule uses Asia/Ulaanbaatar time. Reminders start at 09:00; due dates end at 23:59:59.999. Existing charges retain their original amount and dates; reruns skip existing household/month combinations. Fee changes apply to future charges.
5. Minu Dynamic QR credentials must be the association's own sub-merchant credentials. The owner connects the subMerchant code and password. Login is validated before saving. The server encrypts credentials with AES-256-GCM and snapshots the recipient credentials and amount for every payment.
6. One durable payment intent exists per charge. Retries reuse its QR. Callback payloads never mark bills paid: the server checks the exact saved invoice, merchant and expected amount directly with Minu. Settlement is transactional and idempotent. Uncertain invoice creation is held for review rather than issuing another QR.
7. Every minute the API reconciles pending payments, creates scheduled monthly bills and sends due reminders for unpaid bills with a linked resident and matching verified email. Atomic database claims prevent multiple API replicas from delivering the same reminder. An uncertain SMTP outcome is marked `UNCERTAIN`, not retried automatically. A halted invoice creation is marked `REVIEW`. These cases need operator investigation before any retry/replacement is implemented.

Interest and late-payment penalties are disabled. A legal review and appropriate written agreement are needed before adding them. Manual settlement, refunds, resident reassignment, partial payments and penalty collection are outside this first flow.

## Configuration

- Apply `packages/database/prisma/migrations/20261129090000_soh_billing` using the normal deployment process. It creates five SOH tables and adds foreign keys to existing identity and organization tables.
- `SOH_MINU_ENCRYPTION_KEY`: a stable server secret of at least 32 characters. A sufficiently long `JWT_SECRET` can be a fallback; a dedicated key is preferred. Preserve the key across restarts and deployments. Rotating it requires migrating encrypted credential snapshots, including unsettled payments.
- Existing SMTP settings (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) deliver verification and reminder emails. Use `EMAIL_CAPTURE_FILE` only in non-production tests; never in real delivery.
- Existing Minu endpoint settings are reused. Per-association credentials are configured in the association workspace; no master-merchant fallback is used.
- `API_PUBLIC_URL` must be a public HTTPS API origin for `/api/soh/minu/callback?paymentId=...`. Localhost cannot receive provider callbacks; the app's check button and periodic reconciliation still query Minu.
- Keep the API process running for scheduled jobs. The timer runs in-process; database uniqueness and delivery claims protect multiple replicas. It does not send emails when SMTP is unavailable.

## API contract

All endpoints except the callback require Bearer authentication. Association management requires a current active OWNER membership. Residents are scoped to their linked household IDs.

- `GET /profile`, `POST /email/code { email }`, `POST /email/verify { code }`
- `GET/POST /associations`
- `GET/POST /associations/:id/households`
- `PATCH /associations/:id/households/:householdId`
- `POST /associations/:id/households/:householdId/invite`
- `PUT /associations/:id/minu { merchantCode, username, password }`
- `PUT /associations/:id/schedule { autoBilling, billingDay, reminderDay, dueDay }`
- `POST /associations/:id/billing { period, dueDate, reminderDate }`
- `GET /associations/:id/charges?period=YYYY-MM`
- `GET /resident`, `POST /join { code }`
- `POST /charges/:chargeId/pay`
- `POST /payments/:paymentId/check`
- `POST /associations/:id/payments/:paymentId/check`
- `GET/POST /minu/callback?paymentId=...` (provider verification only)

## Verification

API tests: `src/services/soh/policy.test.ts` and `src/routes/soh/soh.integration.test.ts`. Integration tests require `SOH_INTEGRATION=1` and a localhost database with a name starting `soh_test_`. They mock Minu and capture SMTP messages; they never make actual payments or send real email.

Flutter tests: `test/features/soh/soh_test.dart` plus mini app registry, visibility and home configuration tests. New mini apps are inserted into older configuration lists while explicit hidden/disabled settings stay respected.

The localhost migration was explicitly approved and applied during development. Production migration, a real merchant payment and live SMTP delivery still require deployment configuration and end-to-end operational validation.
