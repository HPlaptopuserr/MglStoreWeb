import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {
  parseDeviceReport,
  verifyDeviceSignature,
  PosDeviceError,
} from "./pos-device";
const report = {
  schemaVersion: 1,
  reportId: "report-a",
  enrollmentId: "enrollment-a",
  deviceId: "device-abcdefghijkl",
  enrollmentGeneration: 1,
  sequence: 1,
  observedAt: new Date().toISOString(),
  softwareVersion: "1.1.0",
  configurationFingerprint: "config-a",
  checks: [{ kind: "DEVICE_HEALTH", result: "PASS" }],
};
test("diagnostic signature authenticates exact serialized bytes and fails malformed input", () => {
  const raw = JSON.stringify(report),
    secret = "secret-for-unit-test";
  const signature = crypto
    .createHmac("sha256", secret)
    .update(raw)
    .digest("hex");
  assert.equal(verifyDeviceSignature(raw, signature, secret), true);
  assert.equal(verifyDeviceSignature(raw + " ", signature, secret), false);
  assert.equal(verifyDeviceSignature(raw, "bad", secret), false);
});
test("device report rejects duplicate checks, non-observation facts, replay-shaped counters and oversized bodies", () => {
  for (const data of [
    { ...report, sequence: 0 },
    { ...report, enrollmentGeneration: 0 },
    { ...report, checks: [...report.checks, ...report.checks] },
    { ...report, checks: [{ kind: "PAYMENT_CONFIGURATION", result: "PASS" }] },
    { ...report, checks: [] },
    { ...report, observedAt: "invalid" },
  ])
    assert.throws(
      () => parseDeviceReport(JSON.stringify(data)),
      PosDeviceError,
    );
  assert.throws(() => parseDeviceReport(" ".repeat(16_385)), PosDeviceError);
});
test("only allowlisted POS identity facts survive; a reported token is never retained", () => {
  const parsed = parseDeviceReport(
    JSON.stringify({
      ...report,
      checks: [
        ...report.checks,
        {
          kind: "POSAPI_MERCHANT",
          result: "PASS",
          facts: {
            posNo: "10047934",
            merchantTins: ["51200503203"],
            version: "3.2.v59",
            token: "must-drop",
            receipt: "must-drop",
          },
        },
      ],
    }),
  );
  assert.deepEqual(parsed.checks[1].facts, {
    posNo: "10047934",
    merchantTins: ["51200503203"],
    version: "3.2.v59",
  });
});
