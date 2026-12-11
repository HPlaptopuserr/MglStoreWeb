# Recover an already-paid Minu card payment

Cashiers rebuild the original basket, then choose **Тохиргоо → Өмнө төлөгдсөн картын гүйлгээтэй холбох**. Choose the payment date and use **Minu-с шалгаж холбох** on the matching amount. Review the basket and use the normal **Гүйлгээ батлах** action to create a sale and receipt.

The reference list comes from this register's existing, unconsumed `CardPaymentAttempt` records, limited to 100 per Ulaanbaatar calendar day. This is not Minu's complete transaction statement. Each attachment calls Minu `checkTxn`; approval and a bank RRN are required, with an invoice identity check when returned by Minu. Manual-card attempts and attempts from other organizations/registers cannot be recovered here. No new invoice, authorization, refund, or charge is made.

Verification changes only the existing payment's approval/RRN metadata. Stock changes occur through the existing sale transaction. A conditional payment claim prevents duplicate consumption; stock, receipt creation, payment consumption, and idempotency recording roll back together when a sale fails. Verified references survive browser reload. Confirmed card payments cannot be removed through payment reset or silently turned into mock receipts after a missing sale endpoint.

Deploy both the API and Vendor application. No schema migration or payment credential changes are required. Local test merchants do not contain production transactions.

## Continue serving customers during an unknown Minu outcome

Vendor retail waits at most 30 seconds for a Minu payment. A confirmed payment continues through normal sale completion. When an unresolved single-card checkout reaches its deadline, Vendor stops its browser wait, clears the unpaid basket and opens the register for a new order. It does not create a deferred basket or display a saved-basket list. Confirmed split payments remain on their original checkout.

The API uses the authorization start time for the same 30-second inquiry window, bounds provider requests by the remaining time and stops automatic background inquiries after expiry. Expiry releases the checkout's provisional stock reservation and records `pollingStoppedAt`; it does not invent a declined or approved bank result. Existing payment records, incoming result notifications and explicit already-paid-payment recovery remain available for accounting.

Pending invoices do not lock the terminal for independent orders. `GET /pos/payments/card/deferred` returns `terminalBlock: null` for compatibility with existing Vendor and Org cashiers. The old save/release endpoints remain compatible for older clients. Same-attempt retries stay idempotent, and a new attempt cannot charge the original unresolved checkout again. Deploy the API before Vendor and refresh existing tills.

## Provider cancellation contract

### Connectivity before starting a card payment

Vendor checks browser connectivity, the payment API recovery capability and, for a local Android PGW terminal, its actual `/health` result before saving a new card request identity or authorizing a payment. `/capabilities` describes the bridge protocol and signing support; it does not prove that the physical terminal is connected. Health checks are bounded and never send `/charge`. An offline browser, unreachable API or disconnected Android terminal produces a payment-not-started message so the cashier can correct the connection and try again. A failure after authorization begins still preserves the original request and must be reconciled.

For Minu Agent, the API verifies cloud authentication with a fresh, bounded login before creating a new attempt or stock reservation. Existing request identities are replayed without starting a second payment. A successful cloud login does **not** prove that the physical Minu terminal is powered on or connected: the supplied provider contract has no terminal readiness endpoint. If Minu accepts an invoice while its terminal is offline, its financial outcome remains unknown, and the 30-second checkout timeout lets the cashier start a new order without declaring the card cancelled.

Reviewed the supplied `AGENT_Terminal_connection - eng.pdf`, POS Agent v1.0 dated 2023-08-30, all seven pages. It documents POST `/agent/login` (page 4), POST `/agent/invoice` (page 5), POST `/agent/checkTxn` (page 6), and a merchant-side Basic Authentication webhook for transaction confirmation (page 7). It does not document cancellation, void/reversal, terminal readiness, or a provider-enforced payment expiry. The webhook is an inbound result notification, not an outbound cancellation operation.

No cancellation endpoint is inferred from this document. A newer provider contract is needed to implement automatic cancellation, including request identity, final cancellation versus acceptance, already-paid responses, and timeout/retry semantics. An exact final cancellation received through the existing invoice inquiry is handled as a decline and permits a new attempt. Elapsed 30 seconds ends automatic inquiries and releases provisional checkout stock; it does not cancel the bank transaction.

## Validation

- API and Vendor strict TypeScript checks.
- Provider parsing, recovery eligibility, browser persistence and missing-endpoint tests.
- `card-recovery.integration.test.ts` exercises HTTP routes with an isolated PostgreSQL database and a synthetic local Minu server, including cashier permissions, amount mismatch, bank refusal/outage, stock rollback, successful receipt creation, idempotent retry and simultaneous duplicate finalization.
- Integration tests require `CARD_RECOVERY_INTEGRATION=1` and a localhost database named `mgl_card_recovery_test_*` with the current Prisma schema. They never run against production. The test creates fixtures inside this disposable database; drop that database after the run.
