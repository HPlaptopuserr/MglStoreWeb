import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  WorkforceRow,
  WorkforceRequest,
  WorkforceRecord,
} from "@mgl/types";
import { nextOvertimeRequest as propose } from "./overtime-request";
const row: WorkforceRow = {
  id: "row",
  userId: "employee",
  date: "2026-12-22",
  employeeName: "Test",
  department: "",
  shiftName: "Day",
  scheduledStart: "2026-12-22T01:00:00Z",
  scheduledEnd: "2026-12-22T10:00:00Z",
  clockIn: "2026-12-22T01:00:00Z",
  clockOut: "2026-12-22T14:15:00Z",
  plannedMinutes: 480,
  workedMinutes: 735,
  lateMinutes: 0,
  earlyMinutes: 0,
  absentMinutes: 0,
  overtimeMinutes: 255,
  approvedOvertimeMinutes: 0,
  status: "CLOCKED_OUT",
  recordIds: ["record"],
};
function nextOvertimeRequest(
  selected: WorkforceRow,
  requests: readonly WorkforceRequest[],
) {
  const record: WorkforceRecord = {
    id: "record",
    userId: row.userId,
    clockIn: selected.clockIn!,
    clockOut: selected.clockOut,
    zoneId: null,
    method: "AUTO",
    totalMinutes: null,
    note: null,
  };
  return propose(selected, requests, [record]);
}
function approval(
  state: WorkforceRequest["state"],
  to = "2026-12-22T12:00:00Z",
): WorkforceRequest {
  return {
    id: "request",
    userId: "employee",
    kind: "OVERTIME",
    state,
    from: "2026-12-22T10:00:00Z",
    to,
    note: "Work",
    decisionNote: null,
    decidedBy: null,
    decidedAt: null,
    createdAt: "2026-12-22T00:00:00Z",
    zoneId: null,
    direction: null,
  };
}
test("closed 22:15 checkout proposes the outside-shift window", () => {
  assert.deepEqual(nextOvertimeRequest(row, []), {
    userId: row.userId,
    from: "2026-12-22T10:00:00.000Z",
    to: "2026-12-22T14:15:00.000Z",
  });
});
test("approved and pending windows are excluded from the next request", () => {
  for (const state of ["PENDING", "APPROVED"] as const) {
    assert.equal(
      nextOvertimeRequest(row, [approval(state)])?.from,
      "2026-12-22T12:00:00.000Z",
    );
    assert.equal(
      nextOvertimeRequest(row, [approval(state, row.clockOut!)]),
      null,
    );
  }
});
test("rejected requests allow resubmission and other employees cannot block a request", () => {
  assert.equal(
    nextOvertimeRequest(row, [approval("REJECTED")])?.from,
    "2026-12-22T10:00:00.000Z",
  );
  assert.equal(
    nextOvertimeRequest(row, [{ ...approval("APPROVED"), userId: "other" }])
      ?.from,
    "2026-12-22T10:00:00.000Z",
  );
});
test("open and ordinary attendance cannot request recorded overtime", () => {
  assert.equal(nextOvertimeRequest({ ...row, clockOut: null }, []), null);
  assert.equal(
    nextOvertimeRequest({ ...row, clockOut: row.scheduledEnd }, []),
    null,
  );
});

test("separate closed sessions do not request the unworked gap between them", () => {
  const record: WorkforceRecord = {
    id: "first",
    userId: row.userId,
    clockIn: row.scheduledEnd!,
    clockOut: "2026-12-22T11:00:00Z",
    zoneId: null,
    method: "AUTO",
    totalMinutes: null,
    note: null,
  };
  const second = {
    ...record,
    id: "second",
    clockIn: "2026-12-22T13:00:00Z",
    clockOut: row.clockOut,
  };
  const selected = { ...row, recordIds: ["first", "second"] };
  assert.equal(
    propose(selected, [], [record, second])?.to,
    "2026-12-22T11:00:00.000Z",
  );
  assert.equal(
    propose(
      selected,
      [approval("APPROVED", "2026-12-22T11:00:00Z")],
      [record, second],
    )?.from,
    "2026-12-22T13:00:00.000Z",
  );
});
