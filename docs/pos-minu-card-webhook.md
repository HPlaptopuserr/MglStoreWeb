# Minu Agent terminal outcome webhook

The POS Agent v1.0 connection guide (2023-08-30), pages 6–7, documents
`/agent/checkTxn` and an inbound transaction confirmation webhook using Basic
Authentication. Its blank `checkTxn` example has API status `000`, `error: "true"`,
and null terminal status/RRN/message. This is not payment or cancellation proof.
The success webhook example also has `error: "true"`, but terminal status `000`.
Token lifetime (30 minutes) is not a pending payment expiration rule.

## Activation

Deploy the API with `POST /api/pos/payments/minu/webhook`, then configure dedicated
`MINU_AGENT_WEBHOOK_USERNAME` and `MINU_AGENT_WEBHOOK_PASSWORD` using Render's
secret environment configuration. Until both are present, the endpoint returns
503 and does not accept notifications. Do not reuse the merchant's Minu login.

Arrange with Minu, through a secure channel, to send terminal transaction outcomes
to `https://mgl-api.onrender.com/api/pos/payments/minu/webhook` using those Basic
Auth credentials over HTTPS. Providing the URL alone does not activate delivery.
Confirm callback retries, retry interval, timeout, and whether HTTP 503 triggers a
retry; the supplied guide does not specify these. Basic Auth passwords must not
appear in source control, ticket text, URLs, logs, or chat messages.

Before considering the integration active, require a Minu-approved test of:

- A successful outcome with `status: "000"`, including without an RRN and with
  `error: "true"` as in the guide.
- An explicit terminal cancellation/decline, duplicate deliveries, and a callback
  concurrent with a `checkTxn` poll.
- Correct invoice, branch and terminal identity. The production Agent terminal
  number and internal `checkTxn.entity.terminalId` may differ; the handler accepts
  the original Agent number or the internal ID already saved for that invoice.
- Basic Auth failure and provider retries following a temporary HTTP 503.
- The cashier's original saved basket resuming through normal sale finalization.

## Processing

The authenticated callback must identify exactly one existing Minu invoice and
match its branch and terminal. Amount must match when supplied; it is omitted in
the guide's sample. Card numbers are not retained. Unknown/intermediate outcomes
are acknowledged without changing payment state or polling timestamps.

Explicit approval/decline uses the same conditional transaction and terminal lock
as polling. Approval and consumed sales cannot be downgraded. Repeated delivery
does not create another payment, sale or audit event. An explicit late approval
after a manual closure restores the original payment to approved and records
`lateApproval: true` in the audit; it does not create or consume a sale. An
optimistic write conflict that would lose the outcome returns 503 for retry.

The original polling payload and invoice history remain intact. A confirmed
decline releases basket stock reservations only when the payment update succeeded
and the basket has no other unresolved payment. Receipt creation and stock
deduction continue through the existing idempotent sale flow.

## Remaining provider dependency

A webhook only helps when Minu delivers a definitive outcome. The guide does not
document a cancellation API, a final-state deadline, or a safe automatic terminal
unlock condition. Do not mark a payment declined merely because it is old, its
response is blank, or the HTTP call timed out. Obtain Minu's supported resolution
procedure and investigate the original invoice before retrying that payment.
This change alone does not guarantee that every unknown payment can be resolved
without a provider or operator check.

## Validation

Run the webhook HTTP and service tests together with Minu parser and reconciliation
tests. They use mocked persistence and synthetic callbacks and never charge a
terminal. Complete the provider delivery checks above after deployment; passing
local tests is not proof that Minu has configured the callback.
