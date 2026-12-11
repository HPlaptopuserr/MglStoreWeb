import assert from "node:assert/strict";
import test from "node:test";
import {
  PosSetupError,
  canonicalJson,
  firstOpenStep,
  initialSteps,
  parseBusinessInput,
  parseIdempotencyKey,
  parseRevision,
  payloadFingerprint,
  readServices,
  readSteps,
  requiredSteps,
  stepsAfterBusinessChange,
} from "./pos-setup.policy";

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof PosSetupError);
    return error.code;
  }
  assert.fail("expected PosSetupError");
};

test("fingerprint ignores key order but not values, operation or scope", () => {
  const a = payloadFingerprint("CREATE_BRANCH", "org:s1", { name: "A", address: "x" });
  const b = payloadFingerprint("CREATE_BRANCH", "org:s1", { address: "x", name: "A" });
  assert.equal(a, b);
  assert.notEqual(a, payloadFingerprint("CREATE_BRANCH", "org:s1", { name: "B", address: "x" }));
  assert.notEqual(a, payloadFingerprint("SELECT_BRANCH", "org:s1", { name: "A", address: "x" }));
  assert.notEqual(a, payloadFingerprint("CREATE_BRANCH", "org:s2", { name: "A", address: "x" }));
  assert.equal(canonicalJson({ b: [1, { d: 1, c: 2 }], a: null }), '{"a":null,"b":[1,{"c":2,"d":1}]}');
});

test("idempotency key must be a UUID and is normalized", () => {
  assert.equal(code(() => parseIdempotencyKey(undefined)), "IDEMPOTENCY_KEY_REQUIRED");
  assert.equal(code(() => parseIdempotencyKey("retry-1")), "IDEMPOTENCY_KEY_REQUIRED");
  assert.equal(
    parseIdempotencyKey(" 3F2504E0-4F89-41D3-9A0C-0305E82C3301 "),
    "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
  );
});

test("expectedRevision must be a non-negative integer", () => {
  assert.equal(parseRevision(0), 0);
  for (const bad of [undefined, -1, 1.5, "1", null])
    assert.equal(code(() => parseRevision(bad)), "VALIDATION");
});

test("business input: restaurant + ANDROID_PGW is excluded (A2), kitchen only for restaurant", () => {
  assert.equal(
    code(() => parseBusinessInput({ mode: "RESTAURANT", services: { cardProvider: "ANDROID_PGW" } })),
    "MODE_NOT_SUPPORTED",
  );
  assert.equal(code(() => parseBusinessInput({ mode: "SELF_SERVICE" })), "VALIDATION");
  assert.equal(code(() => parseBusinessInput({ mode: "RETAIL", services: { cardProvider: "VISA" } })), "VALIDATION");
  assert.equal(code(() => parseBusinessInput({ mode: "RETAIL", services: { qr: "yes" } })), "VALIDATION");
  assert.deepEqual(parseBusinessInput({ mode: "RETAIL", services: { kitchen: true, cardProvider: "ANDROID_PGW" } }), {
    mode: "RETAIL",
    services: { ebarimt: false, cardProvider: "ANDROID_PGW", qr: false, printer: false, kitchen: false },
  });
  assert.equal(parseBusinessInput({ mode: "RESTAURANT", services: { kitchen: true } }).services.kitchen, true);
});

test("required steps are server-derived; INTEGRATIONS only when a service needs it", () => {
  const none = readServices({});
  assert.ok(!requiredSteps(none).includes("INTEGRATIONS"));
  assert.ok(requiredSteps({ ...none, ebarimt: true }).includes("INTEGRATIONS"));
  assert.ok(requiredSteps({ ...none, cardProvider: "MINU_AGENT" }).includes("INTEGRATIONS"));
  assert.equal(requiredSteps(none).length, 6);
});

test("business change marks downstream COMPLETED steps NEEDS_RECHECK, keeps REGISTER", () => {
  const steps = { ...initialSteps(), REGISTER: "COMPLETED", DEVICE: "COMPLETED", SERVICES: "IN_PROGRESS" } as const;
  const changed = stepsAfterBusinessChange({ ...steps }, true);
  assert.equal(changed.BUSINESS, "COMPLETED");
  assert.equal(changed.REGISTER, "COMPLETED");
  assert.equal(changed.DEVICE, "NEEDS_RECHECK");
  assert.equal(changed.SERVICES, "IN_PROGRESS");
  assert.equal(stepsAfterBusinessChange({ ...steps }, false).DEVICE, "COMPLETED");
});

test("persisted JSON readers fail safe", () => {
  assert.deepEqual(readSteps({ BUSINESS: "HACKED", REGISTER: "COMPLETED" }), {
    ...initialSteps(),
    REGISTER: "COMPLETED",
  });
  assert.equal(readServices({ cardProvider: "EVIL", ebarimt: "true" }).cardProvider, null);
  assert.equal(readServices({ ebarimt: "true" }).ebarimt, false);
});

test("current step is the first required step not completed or skipped", () => {
  const steps = { ...initialSteps(), BUSINESS: "COMPLETED", REGISTER: "COMPLETED" } as const;
  assert.equal(firstOpenStep({ ...steps }, requiredSteps(readServices({}))), "SERVICES");
});
