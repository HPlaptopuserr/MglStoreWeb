import assert from "node:assert/strict";
import test from "node:test";
import { Prisma, type CardPaymentAttempt } from "@prisma/client";
import { authenticateMinuWebhook, minuWebhookUpdate, parseMinuWebhook } from "./minu-card-webhook";

const body = { invoice: "MGL-original", branchId: "1", terminalId: "internal-terminal",
  status: "000", error: "true", rrn: null, message: "Гүйлгээ амжилтай" };
function attempt(overrides: Partial<CardPaymentAttempt> = {}): CardPaymentAttempt {
  return { id: "attempt", registerId: "register", organizationId: "org", terminalId: "agent-terminal",
    bridgeUrl: null, amount: new Prisma.Decimal(9000), status: "PENDING", transactionId: null,
    traceno: null, message: null, createdAt: new Date(), updatedAt: new Date(), consumedAt: null,
    initiatedById: null, saleReference: null,
    providerPayload: { provider: "MINU_AGENT", invoice: "MGL-original", branchId: "1",
      checkTxn: { entity: { terminalId: "internal-terminal" } }, terminalGuardVersion: 1 },
    ...overrides };
}
function entity(input: unknown = body) {
  const parsed = parseMinuWebhook(input);
  assert.ok(parsed);
  return parsed;
}

test("Basic authentication fails closed, including unset configuration and malformed headers", () => {
  const header = `Basic ${Buffer.from("merchant:secret").toString("base64")}`;
  assert.equal(authenticateMinuWebhook(header, "merchant", "secret"), true);
  assert.equal(authenticateMinuWebhook(header, "merchant", "other"), false);
  assert.equal(authenticateMinuWebhook(header, undefined, "secret"), false);
  assert.equal(authenticateMinuWebhook(undefined, "merchant", "secret"), false);
  assert.equal(authenticateMinuWebhook("Bearer token", "merchant", "secret"), false);
  assert.equal(authenticateMinuWebhook("Basic ???", "merchant", "secret"), false);
});

test("documented webhook approval works with error=true and no bank RRN", () => {
  const { result, data } = minuWebhookUpdate(attempt(), entity(), "9000.00");
  assert.equal(result.approved, true);
  assert.equal(data?.status, "APPROVED");
  assert.equal(data?.transactionId, "MGL-original");
  assert.equal(data?.traceno, null);
  const payload = data?.providerPayload as Prisma.InputJsonObject;
  assert.deepEqual(payload.checkTxn, { entity: { terminalId: "internal-terminal" } });
  assert.ok(payload.minuWebhook);
});

test("documented blank checkTxn result is not a cancellation or an approval", () => {
  const { result, data } = minuWebhookUpdate(attempt(), entity({ ...body, status: null, message: null }), undefined);
  assert.equal(result.pending, true);
  assert.equal(data, null);
});

test("wrong invoice, branch, terminal and amount cannot resolve a payment", () => {
  for (const replacement of [
    { invoice: "other" }, { branchId: "2" }, { terminalId: "another-terminal" },
  ]) assert.throws(() => minuWebhookUpdate(attempt(), entity({ ...body, ...replacement }), undefined), /MISMATCH/);
  for (const amount of [0, -9000, "", true, {}, "9000oops", 9001])
    assert.throws(() => minuWebhookUpdate(attempt(), entity(), amount), /AMOUNT_MISMATCH/);
  assert.ok(minuWebhookUpdate(attempt(), entity({ ...body, terminalId: "agent-terminal" }), 9000).data);
});

test("repeated callbacks and late failures cannot downgrade approval or consumed sales", () => {
  const failure = entity({ ...body, status: "DECLINED", error: "DECLINED" });
  for (const saved of [attempt({ status: "APPROVED" }), attempt({ consumedAt: new Date() }),
    attempt({ saleReference: "POS-existing" })]) {
    assert.equal(minuWebhookUpdate(saved, failure, undefined).data, null);
    assert.equal(minuWebhookUpdate(saved, entity(), undefined).data, null);
  }
});

test("authenticated late approval remains recoverable after manual closure", () => {
  const { data } = minuWebhookUpdate(attempt({ status: "DECLINED" }), entity(), undefined);
  assert.equal(data?.status, "APPROVED");
  assert.equal(data?.consumedAt, undefined);
  assert.equal(data?.saleReference, undefined);
  assert.equal(minuWebhookUpdate(attempt({ status: "DECLINED" }),
    entity({ ...body, status: "DECLINED" }), undefined).data, null);
});

test("malformed callbacks are rejected and card numbers are not retained", () => {
  for (const input of [null, [], "text", {}, { ...body, invoice: {} }, { ...body, branchId: null },
    { ...body, terminalId: "" }, { ...body, invoice: "x".repeat(129) }])
    assert.equal(parseMinuWebhook(input), null);
  const parsed = entity({ ...body, cardNo: "sensitive-card-number" });
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, "cardNo"), false);
});
