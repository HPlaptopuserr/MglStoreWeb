import assert from "node:assert/strict";
import { test } from "node:test";
import {
  manualAttendancePayload,
  manualAttendanceReportRange,
} from "./manual-attendance";

function form(values: Record<string, string> = {}) {
  const result = new FormData();
  for (const [key, value] of Object.entries({
    userId: "employee-1",
    day: "2026-11-30",
    clockIn: "09:00",
    clockOut: "18:00",
    reason: "  Мартсан цагийг нөхөв  ",
    ...values,
  }))
    result.set(key, value);
  return result;
}

test("full-day entries preserve organization wall time and trim the reason", () => {
  assert.deepEqual(manualAttendancePayload(form(), "both"), {
    userId: "employee-1",
    zoneId: null,
    reason: "Мартсан цагийг нөхөв",
    clockIn: "2026-11-30T09:00:00",
    clockOut: "2026-11-30T18:00:00",
  });
});

test("overnight entries cross month and year boundaries", () => {
  for (const [day, next] of [
    ["2026-11-30", "2026-12-01"],
    ["2026-12-31", "2027-01-01"],
  ]) {
    const result = manualAttendancePayload(
      form({ day, clockIn: "22:00", clockOut: "06:00", overnight: "on" }),
      "both",
    );
    assert.equal(result.clockOut, `${next}T06:00:00`);
  }
});

test("single-direction entries ignore stale overnight and unused time fields", () => {
  assert.equal(
    manualAttendancePayload(form({ clockOut: "invalid" }), "in").clockOut,
    null,
  );
  const result = manualAttendancePayload(
    form({ clockIn: "invalid", overnight: "on" }),
    "out",
  );
  assert.equal(result.clockIn, null);
  assert.equal(result.clockOut, "2026-11-30T18:00:00");
});

test("invalid intervals are rejected before submitting, including over 24 hours", () => {
  assert.throws(
    () => manualAttendancePayload(form({ clockOut: "08:00" }), "both"),
    /дараагийн өдрийн/,
  );
  assert.throws(
    () => manualAttendancePayload(form({ clockOut: "09:00" }), "both"),
    /хойш/,
  );
  assert.throws(
    () => manualAttendancePayload(form({ overnight: "on" }), "both"),
    /24/,
  );
  assert.doesNotThrow(() =>
    manualAttendancePayload(
      form({ clockOut: "09:00", overnight: "on" }),
      "both",
    ),
  );
});

test("missing reasons, employees, invalid dates and times cannot be submitted", () => {
  const invalidValues: Record<string, string>[] = [
    { reason: " " },
    { userId: "" },
    { day: "2026-02-30" },
    { clockIn: "24:00" },
    { clockOut: "" },
  ];
  for (const values of invalidValues) {
    assert.throws(() => manualAttendancePayload(form(values), "both"));
  }
});

test("checkout-only reports include the previous day for overnight records", () => {
  assert.deepEqual(
    manualAttendanceReportRange(
      manualAttendancePayload(form({ day: "2027-01-01" }), "out"),
    ),
    { from: "2026-12-31", to: "2027-01-01" },
  );
  assert.deepEqual(
    manualAttendanceReportRange(
      manualAttendancePayload(
        form({ clockIn: "22:00", clockOut: "06:00", overnight: "on" }),
        "both",
      ),
    ),
    { from: "2026-11-30", to: "2026-11-30" },
  );
});
