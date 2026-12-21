import assert from "node:assert/strict";
import test from "node:test";
import { slots, schedule, requestTransition } from "./policy";
import { canSeePlanContent } from "./calendar";
test("private plans never disclose content to managers or related companies", () => {
  assert.equal(canSeePlanContent("PRIVATE", false, true, false, false), false);
  assert.equal(canSeePlanContent("PRIVATE", false, true, true, false), false);
  assert.equal(canSeePlanContent("LEGACY", false, false, false, false), false);
  assert.equal(canSeePlanContent("LEGACY", false, true, false, false), true);
  assert.equal(
    canSeePlanContent("ORGANIZATION", false, false, false, false),
    true,
  );
  assert.equal(
    canSeePlanContent("ORGANIZATION", false, true, false, true),
    false,
  );
  assert.equal(canSeePlanContent("PRIVATE", true, false, false, false), true);
});
test("working segments validate intervals independently of deadline ranges", () => {
  const s = { startAt: "2026-12-20T09:00:00Z", endAt: "2026-12-20T10:00:00Z" };
  assert.equal(schedule([s], "2026-12-31T00:00:00Z").working.length, 1);
  assert.throws(() => schedule([s], "2026-12-20T08:00:00Z"));
  assert.throws(() => slots([s, s]));
  assert.throws(() => slots([{ ...s, endAt: s.startAt }]));
  assert.throws(() => slots([{ ...s, startAt: "2026-12-20T09:00:00" }]));
  assert.equal(
    slots([s, { startAt: s.endAt, endAt: "2026-12-20T11:00:00Z" }]).length,
    2,
  );
});
test("request consent and execution status are separate and proposals need the other party", () => {
  assert.equal(
    requestTransition("PENDING", "ACCEPT", "recipient", false),
    "CONFIRMED",
  );
  assert.throws(() =>
    requestTransition("PENDING", "ACCEPT", "requester", true),
  );
  assert.equal(
    requestTransition("PENDING", "PROPOSE", "recipient", false),
    "PROPOSED",
  );
  assert.throws(() =>
    requestTransition("PROPOSED", "APPROVE", "recipient", true),
  );
  assert.equal(
    requestTransition("PROPOSED", "APPROVE", "requester", false),
    "CONFIRMED",
  );
  assert.equal(
    requestTransition("CONFIRMED", "PROPOSE", "recipient", false),
    "CHANGE_PROPOSED",
  );
  assert.equal(
    requestTransition("CHANGE_PROPOSED", "DECLINE_CHANGE", "requester", false),
    "CONFIRMED",
  );
  assert.throws(() =>
    requestTransition("CANCELLED", "ACCEPT", "recipient", false),
  );
});
