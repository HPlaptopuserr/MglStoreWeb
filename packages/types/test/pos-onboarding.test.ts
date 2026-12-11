import assert from "node:assert/strict";
import test from "node:test";
import {
  canTransitionPosSetup,
  canFinalizePosSetup,
  type PosSetupSession,
  evaluatePosSetupReadiness,
  evaluatePosSetupWrite,
  type PosDeviceEnrollment,
  type PosSetupEvidence,
  type PosSetupRequirement,
} from "../src/domain/pos-onboarding";

const nowMs = Date.parse("2026-12-04T10:00:00Z");
const target = {
  organizationId: "org-a",
  registerId: "register-a",
  deviceId: "device-a",
};
const enrollment: PosDeviceEnrollment = {
  ...target,
  enrollmentId: "enrollment-a",
  generation: 1,
  status: "ACTIVE",
  capabilities: ["DEVICE", "EBARIMT"],
};
const requirements: readonly PosSetupRequirement[] = [
  {
    kind: "DEVICE_HEALTH",
    allowedSources: ["SIGNED_DEVICE"],
    maxAgeMs: 150_000,
  },
  {
    kind: "POSAPI_MERCHANT",
    allowedSources: ["SIGNED_DEVICE"],
    maxAgeMs: 60_000,
  },
];
function evidence(overrides: Partial<PosSetupEvidence> = {}): PosSetupEvidence {
  return {
    ...target,
    id: "evidence",
    enrollmentId: enrollment.enrollmentId,
    enrollmentGeneration: enrollment.generation,
    kind: "DEVICE_HEALTH",
    source: "SIGNED_DEVICE",
    configurationFingerprint: "config-1",
    observedAt: "2026-12-04T09:59:50Z",
    receivedAt: "2026-12-04T09:59:51Z",
    result: "PASS",
    ...overrides,
  };
}
function readiness(items: readonly PosSetupEvidence[], checks = requirements) {
  return evaluatePosSetupReadiness({
    target,
    enrollment,
    configurationFingerprint: "config-1",
    requirements: checks,
    evidence: items,
    nowMs,
  });
}

test("online alone cannot finalize a cashier while merchant approval is waiting", () => {
  const result = readiness([
    evidence(),
    evidence({ kind: "POSAPI_MERCHANT", result: "WAITING" }),
  ]);
  assert.equal(result.ready, false);
  assert.deepEqual(result.blockers, ["POSAPI_MERCHANT"]);
  assert.equal(
    readiness([evidence(), evidence({ kind: "POSAPI_MERCHANT" })]).ready,
    true,
  );
});

test("cross-organization, cross-register and wrong-device evidence cannot satisfy readiness", () => {
  for (const scope of [
    { organizationId: "org-b" },
    { registerId: "other" },
    { deviceId: "other" },
  ]) {
    assert.equal(readiness([evidence(scope)], [requirements[0]]).ready, false);
  }
});

test("old configuration, stale, invalid and future observations cannot be marked ready", () => {
  for (const overrides of [
    { configurationFingerprint: "old-config" },
    { observedAt: "2026-12-04T09:50:00Z" },
    { observedAt: "invalid" },
    { observedAt: "2026-12-04T10:00:01Z" },
    { receivedAt: "2026-12-04T10:00:01Z" },
  ])
    assert.equal(
      readiness([evidence(overrides)], [requirements[0]]).ready,
      false,
    );
});

test("freshness boundary is inclusive and expired evidence becomes unready", () => {
  assert.equal(
    readiness(
      [evidence({ observedAt: new Date(nowMs - 150_000).toISOString() })],
      [requirements[0]],
    ).ready,
    true,
  );
  assert.equal(
    readiness(
      [evidence({ observedAt: new Date(nowMs - 150_001).toISOString() })],
      [requirements[0]],
    ).ready,
    false,
  );
});

test("a newer failure overrides a still-fresh previous success in any input order", () => {
  const failed = evidence({
    id: "new",
    observedAt: "2026-12-04T09:59:55Z",
    receivedAt: "2026-12-04T09:59:56Z",
    result: "FAIL",
  });
  for (const items of [
    [evidence(), failed],
    [failed, evidence()],
  ]) {
    assert.equal(readiness(items, [requirements[0]]).ready, false);
  }
});

test("conflicting observations at the same instant fail closed", () => {
  const failed = evidence({
    result: "FAIL",
    observedAt: "2026-12-04T09:59:50.000Z",
    receivedAt: "2026-12-04T09:59:51.000Z",
  });
  for (const items of [
    [evidence(), failed],
    [failed, evidence()],
  ]) {
    assert.equal(readiness(items, [requirements[0]]).ready, false);
  }
});

test("human/browser-style confirmation cannot substitute for trusted remote device evidence", () => {
  assert.equal(
    readiness([evidence({ source: "HUMAN_CONFIRMATION" })], [requirements[0]])
      .ready,
    false,
  );
  const print: PosSetupRequirement = {
    kind: "PRINT_CONFIRMED",
    allowedSources: ["HUMAN_CONFIRMATION"],
    maxAgeMs: 60_000,
  };
  assert.equal(
    readiness(
      [evidence({ kind: "PRINT_CONFIRMED", source: "SIGNED_DEVICE" })],
      [print],
    ).ready,
    false,
  );
  assert.equal(
    readiness(
      [evidence({ kind: "PRINT_CONFIRMED", source: "HUMAN_CONFIRMATION" })],
      [print],
    ).ready,
    true,
  );
});

test("missing or invalid server policy cannot finalize a setup", () => {
  assert.equal(readiness([], []).invalidPolicy, true);
  assert.equal(
    readiness([evidence()], [{ ...requirements[0], maxAgeMs: NaN }])
      .invalidPolicy,
    true,
  );
  assert.equal(
    readiness([evidence()], [{ ...requirements[0], allowedSources: [] }])
      .invalidPolicy,
    true,
  );
});

test("neutral enrollment needs no card provider and can report only tax/printer capabilities", () => {
  const enrollment: PosDeviceEnrollment = {
    ...target,
    enrollmentId: "enrollment",
    generation: 1,
    status: "ACTIVE",
    capabilities: ["EBARIMT", "PRINTER"],
  };
  assert.deepEqual(enrollment.capabilities, ["EBARIMT", "PRINTER"]);
  assert.equal("cardProviderType" in enrollment, false);
});

test("cancelled sessions are terminal while READY can explicitly reopen for revalidation", () => {
  assert.equal(canTransitionPosSetup("CANCELLED", "IN_PROGRESS"), false);
  assert.equal(canTransitionPosSetup("DRAFT", "READY"), false);
  assert.equal(canTransitionPosSetup("WAITING_USER", "READY"), false);
  assert.equal(canTransitionPosSetup("READY", "IN_PROGRESS"), true);
});

test("stale writes conflict but a committed retry reuses the original result", () => {
  const input = {
    expectedRevision: 1,
    currentRevision: 2,
    payloadFingerprint: "payload",
    existingOperation: null,
  };
  assert.equal(evaluatePosSetupWrite(input), "CONFLICT");
  assert.equal(
    evaluatePosSetupWrite({ ...input, expectedRevision: 2 }),
    "APPLY",
  );
  assert.equal(
    evaluatePosSetupWrite({
      ...input,
      existingOperation: {
        payloadFingerprint: "payload",
        resultId: "existing-register",
      },
    }),
    "REUSE_RESULT",
  );
  assert.equal(
    evaluatePosSetupWrite({
      ...input,
      existingOperation: {
        payloadFingerprint: "different",
        resultId: "existing-register",
      },
    }),
    "CONFLICT",
  );
});

test("revocation and reenrollment invalidate old evidence even for the same device and configuration", () => {
  const check = (
    activeEnrollment: PosDeviceEnrollment,
    records: readonly PosSetupEvidence[],
  ) =>
    evaluatePosSetupReadiness({
      target,
      enrollment: activeEnrollment,
      configurationFingerprint: "config-1",
      requirements: [requirements[0]],
      evidence: records,
      nowMs,
    });
  assert.equal(
    check({ ...enrollment, status: "REVOKED" }, [evidence()]).ready,
    false,
  );
  assert.equal(
    check({ ...enrollment, generation: 2 }, [evidence()]).ready,
    false,
  );
  assert.equal(
    check({ ...enrollment, enrollmentId: "replacement" }, [evidence()]).ready,
    false,
  );
  assert.equal(
    check({ ...enrollment, generation: 2 }, [
      evidence({ enrollmentGeneration: 2 }),
    ]).ready,
    true,
  );
});

test("finalization requires every required step completed and an active workflow", () => {
  const steps: PosSetupSession["steps"] = {
    BUSINESS: "COMPLETED",
    REGISTER: "COMPLETED",
    SERVICES: "COMPLETED",
    DEVICE: "COMPLETED",
    INTEGRATIONS: "COMPLETED",
    SALES_PREPARATION: "COMPLETED",
    VERIFICATION: "COMPLETED",
  };
  const input = {
    status: "IN_PROGRESS" as const,
    steps,
    requiredSteps: ["DEVICE", "VERIFICATION"] as const,
    readiness: { ready: true, blockers: [], invalidPolicy: false },
  };
  assert.equal(canFinalizePosSetup(input), true);
  for (const state of ["WAITING_USER", "SKIPPED", "NEEDS_RECHECK"] as const) {
    assert.equal(
      canFinalizePosSetup({ ...input, steps: { ...steps, DEVICE: state } }),
      false,
    );
  }
  assert.equal(canFinalizePosSetup({ ...input, status: "CANCELLED" }), false);
  assert.equal(
    canFinalizePosSetup({
      ...input,
      readiness: { ...input.readiness, ready: false },
    }),
    false,
  );
  assert.equal(canFinalizePosSetup({ ...input, requiredSteps: [] }), false);
});
