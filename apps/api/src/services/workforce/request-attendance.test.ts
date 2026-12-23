import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { prisma, type Prisma } from "@mgl/database";
import { WorkforceError } from "./access";
import { applyAttendance } from "./request-attendance";

const request = {
  userId: "employee",
  organizationId: "organization",
  kind: "CORRECTION",
  direction: "IN",
  zoneId: "zone",
  recordId: null as string | null,
  from: new Date("2026-12-12T01:01:00Z"),
  to: new Date("2026-12-12T10:01:00Z"),
  note: "Мартсан",
};
const record: Awaited<
  ReturnType<typeof prisma.attendanceRecord.findFirstOrThrow>
> = {
  id: "record",
  userId: request.userId,
  organizationId: request.organizationId,
  zoneId: request.zoneId,
  clockIn: request.from,
  clockOut: null,
  totalMinutes: null,
  clockInMethod: "AUTO",
  clockOutMethod: null,
  clockInLat: null,
  clockInLng: null,
  clockOutLat: null,
  clockOutLng: null,
  note: null,
  status: "PRESENT",
  createdAt: request.from,
  updatedAt: request.from,
};

const restores: (() => void)[] = [];
function stub<T extends (...args: never[]) => unknown>(
  target: object,
  key: string,
  implementation: T,
) {
  const previous: unknown = Reflect.get(target, key);
  const fn = mock.fn(implementation);
  Reflect.set(target, key, fn);
  restores.push(() => {
    Reflect.set(target, key, previous);
  });
  return fn;
}
beforeEach(() => {
  stub(
    prisma.attendanceRecord,
    "findFirst",
    async (_args?: Prisma.AttendanceRecordFindFirstArgs) => null,
  );
  stub(
    prisma.attendanceRecord,
    "findMany",
    async (
      _args: Prisma.AttendanceRecordFindManyArgs,
    ): Promise<(typeof record)[]> => [],
  );
  stub(prisma.workforceRequest, "findFirst", async () => null);
});
afterEach(() => {
  for (const restore of restores.splice(0).reverse()) restore();
});

function stubCreate() {
  stub(prisma.attendanceZone, "findFirst", async () => ({ id: "zone" }));
  return stub(
    prisma.attendanceRecord,
    "create",
    async (_args: Prisma.AttendanceRecordCreateArgs) => record,
  );
}

test("correction interval records both times and worked minutes without selecting a later open shift", async () => {
  const find = stub(
    prisma.attendanceRecord,
    "findFirst",
    async (_args?: Prisma.AttendanceRecordFindFirstArgs) => null,
  );
  const create = stubCreate();
  const change = await applyAttendance(prisma, request);
  assert.equal(change?.before, null);
  assert.equal(change?.after.id, record.id);
  assert.equal(find.mock.callCount(), 0);
  const data = create.mock.calls[0].arguments[0]?.data;
  assert.equal(data?.clockIn, request.from);
  assert.equal(data?.clockOut, request.to);
  assert.equal(data?.totalMinutes, 540);
  assert.equal(data?.clockInMethod, "AUTO");
  assert.equal(data?.clockOutMethod, "AUTO");
  assert.equal(data?.clockInLat, null);
  assert.equal(data?.clockInLng, null);
});

test("correction interval updates the selected record and excludes it from overlap checks", async () => {
  const find = stub(
    prisma.attendanceRecord,
    "findFirst",
    async (
      _args?: Prisma.AttendanceRecordFindFirstArgs,
    ): Promise<typeof record | null> => null,
  );
  find.mock.mockImplementationOnce(async () => record, 0);

  const update = stub(
    prisma.attendanceRecord,
    "update",
    async (_args: Prisma.AttendanceRecordUpdateArgs) => record,
  );
  const change = await applyAttendance(prisma, {
    ...request,
    recordId: record.id,
  });
  assert.equal(change?.before, record);
  assert.equal(find.mock.callCount(), 1);
  const input = update.mock.calls[0].arguments[0];
  assert.deepEqual(input?.where, { id: record.id });
  assert.equal(input?.data.clockIn, request.from);
  assert.equal(input?.data.clockOut, request.to);
  assert.equal(input?.data.totalMinutes, 540);
});

test("multiple overlapping correction records fail with a specific explanation before writing", async () => {
  const overlaps = stub(
    prisma.attendanceRecord,
    "findMany",
    async (
      _args: Prisma.AttendanceRecordFindManyArgs,
    ): Promise<(typeof record)[]> => [],
  );
  overlaps.mock.mockImplementationOnce(
    async () => [record, { ...record, id: "second" }],
    1,
  );
  const create = stubCreate();
  await assert.rejects(
    applyAttendance(prisma, request),
    (error: unknown) =>
      error instanceof WorkforceError &&
      error.status === 409 &&
      error.message.includes("2026-12-12") &&
      error.message.includes("Засах ирцээ"),
  );
  assert.equal(create.mock.callCount(), 0);
});

test("a deleted selected record cannot silently become a new attendance record", async () => {
  stub(
    prisma.attendanceRecord,
    "findFirst",
    async (_args?: Prisma.AttendanceRecordFindFirstArgs) => null,
  );
  const create = stubCreate();
  await assert.rejects(
    applyAttendance(prisma, { ...request, recordId: "deleted" }),
    (error: unknown) => error instanceof WorkforceError && error.status === 409,
  );
  assert.equal(create.mock.callCount(), 0);
});

test("correction intervals cannot register a future clock-out", async () => {
  const create = stubCreate();
  await assert.rejects(
    applyAttendance(prisma, { ...request, to: new Date(Date.now() + 3600000) }),
    (error: unknown) => error instanceof WorkforceError && error.status === 400,
  );
  assert.equal(create.mock.callCount(), 0);
});

test("single-timestamp correction and remote clock-ins remain open", async () => {
  stub(
    prisma.attendanceRecord,
    "findFirst",
    async (_args?: Prisma.AttendanceRecordFindFirstArgs) => null,
  );
  const create = stubCreate();
  await applyAttendance(prisma, { ...request, to: request.from });
  await applyAttendance(prisma, { ...request, kind: "REMOTE" });
  assert.equal(create.mock.callCount(), 2);
  for (const call of create.mock.calls) {
    assert.equal(call.arguments[0]?.data.clockIn, request.from);
    assert.equal(call.arguments[0]?.data.clockOut, undefined);
  }
});

test("directional clock-out closes the open record using the requested end time", async () => {
  const find = stub(
    prisma.attendanceRecord,
    "findFirst",
    async (
      _args?: Prisma.AttendanceRecordFindFirstArgs,
    ): Promise<typeof record | null> => record,
  );
  const update = stub(
    prisma.attendanceRecord,
    "update",
    async (_args: Prisma.AttendanceRecordUpdateArgs) => record,
  );
  find.mock.mockImplementationOnce(async () => null, 1);
  await applyAttendance(prisma, { ...request, direction: "OUT" });
  const data = update.mock.calls[0].arguments[0]?.data;
  assert.equal(data?.clockOut, request.to);
  assert.equal(data?.totalMinutes, 540);
});

test("leave and overtime approval do not create attendance", async () => {
  const create = stubCreate();
  for (const kind of ["LEAVE", "OVERTIME"])
    assert.equal(
      await applyAttendance(prisma, { ...request, kind }),
      undefined,
    );
  assert.equal(create.mock.callCount(), 0);
});

test("an existing open arrival is completed with the requested departure without changing arrival", async () => {
  const existing = { ...record, clockIn: new Date("2026-12-12T00:30:00Z") };
  const overlaps = stub(
    prisma.attendanceRecord,
    "findMany",
    async (
      _args: Prisma.AttendanceRecordFindManyArgs,
    ): Promise<(typeof record)[]> => [],
  );
  overlaps.mock.mockImplementationOnce(async () => [existing], 1);
  const update = stub(
    prisma.attendanceRecord,
    "update",
    async (_args: Prisma.AttendanceRecordUpdateArgs) => record,
  );
  const create = stubCreate();
  await applyAttendance(prisma, request);
  const data = update.mock.calls[0].arguments[0].data;
  assert.equal(data.clockIn, existing.clockIn);
  assert.equal(data.clockOut, request.to);
  assert.equal(data.totalMinutes, 571);
  assert.equal(create.mock.callCount(), 0);
});

test("a single closed same-day record is corrected in place instead of duplicated", async () => {
  const existing = {
    ...record,
    clockIn: new Date("2026-12-12T02:18:20Z"),
    clockOut: new Date("2026-12-12T10:06:15Z"),
  };
  const overlaps = stub(
    prisma.attendanceRecord,
    "findMany",
    async (
      _args: Prisma.AttendanceRecordFindManyArgs,
    ): Promise<(typeof record)[]> => [],
  );
  overlaps.mock.mockImplementationOnce(async () => [existing], 1);
  const update = stub(
    prisma.attendanceRecord,
    "update",
    async (_args: Prisma.AttendanceRecordUpdateArgs) => record,
  );
  const create = stubCreate();
  await applyAttendance(prisma, request);
  assert.equal(update.mock.calls[0].arguments[0].where.id, existing.id);
  assert.equal(update.mock.calls[0].arguments[0].data.clockIn, request.from);
  assert.equal(update.mock.calls[0].arguments[0].data.totalMinutes, 540);
  assert.equal(create.mock.callCount(), 0);
});

test("legacy approved correction closes only its exact unfinished record before a later backfill", async () => {
  const previous = {
    ...record,
    id: "legacy",
    clockIn: new Date("2026-12-03T00:30:00Z"),
    note: "[Батлагдсан хүсэлт] Мартсан",
  };
  const end = new Date("2026-12-03T10:00:00Z");
  const overlaps = stub(
    prisma.attendanceRecord,
    "findMany",
    async (
      _args: Prisma.AttendanceRecordFindManyArgs,
    ): Promise<(typeof record)[]> => [],
  );
  overlaps.mock.mockImplementationOnce(async () => [previous], 0);
  stub(prisma.workforceRequest, "findFirst", async () => ({
    recordId: null,
    note: "Мартсан",
    to: end,
  }));
  const update = stub(
    prisma.attendanceRecord,
    "update",
    async (_args: Prisma.AttendanceRecordUpdateArgs) => ({
      ...previous,
      clockOut: end,
    }),
  );
  stubCreate();
  const change = await applyAttendance(prisma, request);
  assert.equal(change?.repairs.length, 1);
  assert.equal(update.mock.calls[0].arguments[0].data.clockOut, end);
  assert.equal(update.mock.calls[0].arguments[0].data.totalMinutes, 570);
});

test("an unrelated older open record is never silently closed or shifted to another day", async () => {
  const previous = { ...record, clockIn: new Date("2026-12-03T00:30:00Z") };
  stub(
    prisma.attendanceRecord,
    "findMany",
    async (_args: Prisma.AttendanceRecordFindManyArgs) => [previous],
  );
  const update = stub(
    prisma.attendanceRecord,
    "update",
    async (_args: Prisma.AttendanceRecordUpdateArgs) => record,
  );
  await assert.rejects(
    applyAttendance(prisma, request),
    (error: unknown) => error instanceof WorkforceError && error.status === 409,
  );
  assert.equal(update.mock.callCount(), 0);
});

test("historical departure approval targets the chosen record and preserves its arrival", async () => {
  const older = {
    ...record,
    id: "older",
    clockIn: new Date("2026-12-10T01:00:00Z"),
  };
  const find = stub(
    prisma.attendanceRecord,
    "findFirst",
    async (_args?: Prisma.AttendanceRecordFindFirstArgs) =>
      null as typeof record | null,
  );
  find.mock.mockImplementationOnce(async () => older, 0);
  const update = stub(
    prisma.attendanceRecord,
    "update",
    async (_args: Prisma.AttendanceRecordUpdateArgs) => older,
  );
  const to = new Date("2026-12-10T10:00:00Z");
  const result = await applyAttendance(prisma, {
    ...request,
    direction: "OUT",
    recordId: older.id,
    from: older.clockIn,
    to,
  });
  assert.equal(update.mock.calls[0].arguments[0].where.id, older.id);
  assert.equal(update.mock.calls[0].arguments[0].data.clockOut, to);
  assert.equal(update.mock.calls[0].arguments[0].data.clockIn, undefined);
  assert.equal(update.mock.calls[0].arguments[0].data.totalMinutes, 540);
  assert.equal(result?.before?.id, older.id);
});

test("departure approval rejects a time that crosses a later attendance record", async () => {
  const find = stub(
    prisma.attendanceRecord,
    "findFirst",
    async (_args?: Prisma.AttendanceRecordFindFirstArgs) => record,
  );
  find.mock.mockImplementationOnce(async () => ({ ...record, id: "later" }), 1);
  const update = stub(
    prisma.attendanceRecord,
    "update",
    async (_args: Prisma.AttendanceRecordUpdateArgs) => record,
  );
  await assert.rejects(
    applyAttendance(prisma, {
      ...request,
      direction: "OUT",
      recordId: record.id,
    }),
    /давхцаж/,
  );
  assert.equal(update.mock.callCount(), 0);
});
