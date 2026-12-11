import assert from "node:assert/strict";
import test from "node:test";
import {
  cardOperationIssue,
  operationalMessage,
  operationsRevision,
  parseOperationsChange,
  recentObservationHealth,
} from "./pos-operations.policy";
test("operations changes require an allowed service, boolean and configuration revision", () => {
  const revision = operationsRevision({ enabled: true });
  assert.ok(
    parseOperationsChange(
      { enabled: false, expectedRevision: revision },
      "QR_MENU",
    ),
  );
  assert.equal(
    parseOperationsChange(
      { enabled: "false", expectedRevision: revision },
      "QR_MENU",
    ),
    null,
  );
  assert.equal(parseOperationsChange({ enabled: false }, "POS"), null);
  assert.equal(
    parseOperationsChange(
      { enabled: false, expectedRevision: revision },
      "BRIDGE",
    ),
    null,
  );
  assert.notEqual(revision, operationsRevision({ enabled: false }));
});
test("logs redact operational secrets and reject provider payloads", () => {
  const message = operationalMessage(
    "token=abcdef password=secret Bearer abc.def https://bank.example/key 1234567890123456",
    "safe",
  );
  for (const value of [
    "abcdef",
    "secret",
    "abc.def",
    "bank.example",
    "1234567890123456",
  ])
    assert.ok(!message.includes(value));
  assert.equal(operationalMessage('{"secret":"x"}', "safe"), "safe");
  assert.ok(operationalMessage("a".repeat(400), "safe").length <= 300);
});
test("enabled configuration and stale observations cannot prove current health", () => {
  const now = Date.now();
  assert.equal(recentObservationHealth(undefined, true, now), "UNKNOWN");
  assert.equal(
    recentObservationHealth(
      { severity: "INFO", observedAt: new Date(now - 181000) },
      true,
      now,
    ),
    "UNKNOWN",
  );
  assert.equal(
    recentObservationHealth(
      { severity: "ERROR", observedAt: new Date(now) },
      true,
      now,
    ),
    "ERROR",
  );
  assert.equal(
    recentObservationHealth(
      { severity: "INFO", observedAt: new Date(now) },
      false,
      now,
    ),
    "NOT_CONFIGURED",
  );
});

test("unlinked approvals and uncertain payments stay visible, declines are not locks", () => {
  assert.equal(
    cardOperationIssue("APPROVED").code,
    "CARD_APPROVED_SALE_MISSING",
  );
  assert.equal(cardOperationIssue("PENDING").code, "CARD_PAYMENT_UNRESOLVED");
  assert.equal(cardOperationIssue("FAILED").severity, "WARNING");
  assert.equal(cardOperationIssue("DECLINED").severity, "INFO");
});
