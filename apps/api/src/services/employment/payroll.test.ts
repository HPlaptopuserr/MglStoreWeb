import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@mgl/database";
import { defaultShift } from "./calendar";
import { estimatePayroll } from "./payroll-calculation";

type Input = Parameters<typeof estimatePayroll>[0];
const time = (date: string, hour: string) =>
  new Date(date + "T" + hour + ":00+08:00");
const punch = (
  date: string,
  start = "09:00",
  end: string | null = "18:00",
) => ({
  id: date + start,
  userId: "employee",
  clockIn: time(date, start).toISOString(),
  clockOut: end ? time(date, end).toISOString() : null,
});
function calendar(): Input {
  return {
    month: "2026-05",
    now: time("2026-06-03", "12:00"),
    timeZone: "Asia/Ulaanbaatar",
    lateGraceMinutes: 0,
    employee: {
      userId: "employee",
      active: true,
      name: "Туршилт",
      department: "",
      joinedAt: "2020-01-01",
      employmentEndedAt: null,
    },
    rates: [
      {
        id: "one",
        monthlySalary: new Prisma.Decimal(3000000),
        startsOn: time("2026-04-01", "12:00"),
        endsOn: null,
        baseShift: defaultShift,
      },
    ],
    records: [],
    assignments: [],
    shifts: [],
    leaves: [],
    overtime: [],
  };
}
function fullMonth() {
  const input = calendar();
  const scheduled = estimatePayroll(input).days.filter(
    (d) => d.plannedMinutes > 0,
  );
  input.records = scheduled.map((d) => punch(d.date));
  return input;
}
test("21 full, punctual days give 100% and the exact monthly salary", () => {
  const result = estimatePayroll(fullMonth());
  assert.equal(result.totals.scheduledDays, 21);
  assert.equal(result.totals.attendancePercent, 100);
  assert.equal(result.totals.punctualPercent, 100);
  assert.equal(result.totals.punctualFullDays, 21);
  assert.equal(result.estimate, "3000000");
  assert.equal(result.days[0].dayRate, "142857.14");
});
test("one seven-hour day is 7/8 of one daily rate, round the month only once", () => {
  const input = fullMonth();
  input.records[0] = punch("2026-05-01", "10:00");
  const result = estimatePayroll(input);
  assert.equal(result.days[0].workedMinutes, 420);
  assert.equal(result.days[0].amount, "125000");
  assert.equal(result.estimate, "2982143");
  assert.equal(result.totals.attendancePercent, 99.4);
  assert.equal(result.totals.punctualPercent, 95.24);
  assert.equal(result.totals.presentDays, 21);
  assert.equal(result.totals.absentDays, 0);
  assert.equal(result.totals.lateDays, 1);
  assert.equal(result.totals.shortDays, 1);
});
test("each scheduled working day carries equal weight even on a shorter rostered shift", () => {
  const input = fullMonth();
  input.records[0] = punch("2026-05-01", "09:00", "13:00");
  input.shifts = [
    {
      ...defaultShift,
      id: "short",
      name: "Богино",
      endMinute: 780,
      breakMinutes: 0,
    },
  ];
  input.assignments = [
    {
      userId: "employee",
      shiftId: "short",
      from: "2026-05-01",
      to: "2026-05-01",
    },
  ];
  const result = estimatePayroll(input);
  assert.equal(result.days[0].plannedMinutes, 240);
  assert.equal(result.days[0].amount, "142857");
  assert.equal(result.estimate, "3000000");
  assert.equal(result.totals.attendancePercent, 100);
});
test("absent, paid, unpaid, unclassified, overlapping and partial leave stay distinguishable", () => {
  const input = fullMonth();
  input.records.shift();
  assert.equal(estimatePayroll(input).totals.absentDays, 1);
  const leave = {
    id: "l",
    from: time("2026-05-01", "09:00"),
    to: time("2026-05-01", "18:00"),
    note: "Шалтгаан",
    leavePay: null as string | null,
    leaveCategory: "PERSONAL",
  };
  input.leaves = [leave];
  for (const pay of [null, "UNPAID", "PAID"]) {
    leave.leavePay = pay;
    const result = estimatePayroll(input);
    assert.equal(result.totals.absentDays, 0);
    assert.equal(result.totals.leaveDays, 1);
    assert.equal(result.totals.presentDays, 20);
    assert.equal(result.totals.reviewLeaveMinutes, pay === null ? 480 : 0);
    assert.equal(result.totals.unpaidLeaveMinutes, pay === "UNPAID" ? 480 : 0);
    assert.equal(result.estimate, pay === "PAID" ? "3000000" : "2857143");
  }
  input.records.push(punch("2026-05-01", "09:00", "11:00"));
  const result = estimatePayroll(input);
  assert.equal(result.totals.paidLeaveMinutes, 360);
  assert.equal(result.estimate, "3000000");
});
test("effective salary and a new probation end prevent double pay and old rate revival", () => {
  const input = fullMonth();
  input.rates[0].startsOn = time("2026-05-05", "12:00");
  input.rates.push({
    ...input.rates[0],
    id: "two",
    monthlySalary: new Prisma.Decimal(4200000),
    startsOn: time("2026-05-11", "12:00"),
    endsOn: time("2026-05-15", "12:00"),
  });
  const result = estimatePayroll(input);
  assert.equal(result.days[0].amount, null);
  assert.equal(result.days[4].amount, "142857");
  assert.equal(result.days[10].amount, "200000");
  assert.equal(result.days[17].amount, null);
  assert.deepEqual(
    result.salaryRates.map((r) => r.monthDays),
    [21, 21],
  );
  input.rates = [];
  assert.equal(estimatePayroll(input).estimate, null);
});
test("date and month boundaries, open shifts and breaks stop the live counter correctly", () => {
  const input = calendar();
  input.records = [punch("2026-05-01", "08:00", null)];
  for (const [hour, phase, minutes] of [
    ["08:50", "WAITING", 0],
    ["10:00", "WORKING", 60],
    ["13:30", "BREAK", 240],
    ["17:00", "WORKING", 420],
    ["19:00", "ENDED", 480],
  ] as const) {
    input.now = time("2026-05-01", hour);
    const result = estimatePayroll(input),
      c = result.counter;
    assert.ok(c);
    assert.equal(c.phase, phase);
    assert.equal(c.workedMs, minutes * 60_000);
    assert.equal(c.clockInLocal, "08:00");
    assert.equal(result.estimate, "0");
    assert.equal(result.totals.absentDays, 0);
    assert.ok(c.windows.every((w) => Date.parse(w.start) >= +input.now));
  }
  input.now = time("2026-05-01", "17:30");
  input.records = [
    punch("2026-05-01", "09:00", "12:00"),
    punch("2026-05-01", "11:30", "17:00"),
  ];
  const closed = estimatePayroll(input);
  assert.equal(closed.counter?.phase, "CLOSED");
  assert.equal(closed.counter?.workedMs, 420 * 60_000);
  assert.equal(closed.counter?.clockOutLocal, "17:00");
  assert.equal(closed.estimate, "125000");
  input.records = [punch("2026-05-01", "09:00", null)];
  input.now = time("2026-05-19", "09:00");
  const stale = estimatePayroll(input);
  assert.equal(stale.counter, null);
  assert.equal(stale.totals.workedMinutes, 0);
  assert.equal(stale.estimate, "0");
  input.rates[0].baseShift = {
    startMinute: 1320,
    endMinute: 360,
    breakMinutes: 0,
    weekdays: [0, 1, 2, 3, 4],
  };
  input.records = [punch("2026-05-31", "22:00", null)];
  input.now = time("2026-06-01", "01:00");
  const overnight = estimatePayroll(input).counter;
  assert.ok(overnight);
  assert.equal(overnight.date, "2026-05-31");
  assert.equal(overnight.workedMs, 2 * 3600_000);
  assert.equal(overnight.phase, "MISSING_CLOCK_OUT");
  assert.equal(overnight.open, false);
  assert.deepEqual(overnight.windows, []);
  input.now = time("2026-06-01", "06:05");
  assert.equal(estimatePayroll(input).counter?.phase, "MISSING_CLOCK_OUT");
  input.records[0].clockOut = time("2026-06-01", "06:00").toISOString();
  assert.equal(estimatePayroll(input).counter?.phase, "CLOSED");
});
test("out-of-shift punches are visible and stale open punches never earn approved overtime", () => {
  const input = calendar();
  input.records = [punch("2026-05-04", "19:00", "21:00")];
  let result = estimatePayroll(input);
  assert.equal(result.days[3].status, "OUTSIDE_SHIFT");
  assert.equal(result.days[3].workedMinutes, 120);
  assert.equal(result.days[3].extraMinutes, 120);
  assert.equal(result.days[3].amount, "0");
  assert.equal(result.totals.presentDays, 1);
  assert.equal(result.totals.absentDays, 21);
  input.records = [punch("2026-05-04", "06:00", "07:00")];
  result = estimatePayroll(input);
  assert.equal(result.days[3].status, "OUTSIDE_SHIFT");
  assert.equal(result.days[3].extraMinutes, 60);
  assert.equal(result.days[3].amount, "0");
  assert.equal(result.totals.absentDays, 21);
  input.records = [punch("2026-05-04", "09:00", null)];
  input.overtime = [
    {
      kind: "OVERTIME",
      state: "APPROVED",
      userId: "employee",
      from: time("2026-05-04", "18:00").toISOString(),
      to: time("2026-05-04", "20:00").toISOString(),
    },
  ];
  result = estimatePayroll(input);
  assert.equal(result.totals.approvedOvertimeMinutes, 0);
});
test("mid-month estimate never marks future days or a currently running shift absent", () => {
  const input = calendar();
  input.now = time("2026-05-04", "12:00");
  const result = estimatePayroll(input);
  assert.equal(result.totals.eligibleDays, 1);
  assert.equal(result.totals.absentDays, 1);
  assert.equal(result.days[3].status, "UNRECORDED");
  assert.equal(result.days[4].status, "FUTURE");
});
test("a workweek changing mid-month still pays exactly one monthly salary for 100% attendance", () => {
  const input = calendar();
  input.rates.push({
    ...input.rates[0],
    id: "six",
    startsOn: time("2026-05-16", "12:00"),
    baseShift: { ...defaultShift, weekdays: [1, 2, 3, 4, 5, 6] },
  });
  input.records = estimatePayroll(input)
    .days.filter((d) => d.plannedMinutes > 0)
    .map((d) => punch(d.date));
  const result = estimatePayroll(input);
  assert.equal(result.totals.scheduledDays, 24);
  assert.equal(result.estimate, "3000000");
  assert.equal(result.totals.attendancePercent, 100);
  assert.deepEqual(
    result.salaryRates.map((r) => r.monthDays),
    [24, 24],
  );
});
test("an actual full rostered shift pays one daily rate across seasonal clock changes", () => {
  for (const [month, date, start, end, plan] of [
    [
      "2026-11",
      "2026-11-01",
      "2026-11-01T00:00:00-04:00",
      "2026-11-01T08:00:00-05:00",
      540,
    ],
    [
      "2026-03",
      "2026-03-08",
      "2026-03-08T00:00:00-05:00",
      "2026-03-08T08:00:00-04:00",
      420,
    ],
  ] as const) {
    const input = calendar();
    input.month = month;
    input.timeZone = "America/New_York";
    input.now = new Date(+new Date(end) + 60_000);
    input.rates[0].startsOn = new Date("2020-01-01");
    input.rates[0].baseShift = {
      weekdays: [0],
      startMinute: 0,
      endMinute: 480,
      breakMinutes: 0,
    };
    input.records = [
      {
        id: "clock",
        userId: "employee",
        clockIn: new Date(start).toISOString(),
        clockOut: new Date(end).toISOString(),
      },
    ];
    const result = estimatePayroll(input),
      day = result.days.find((d) => d.date === date)!;
    assert.equal(day.plannedMinutes, plan);
    assert.equal(day.attendancePercent, 100);
    assert.equal(day.amount, "600000");
    assert.equal(result.counter?.workedMs, plan * 60000);
  }
});

test("running work accrues a separate preview without settling open payroll", () => {
  const input = calendar();
  input.now = time("2026-05-01", "10:00");
  input.records = [punch("2026-05-01", "09:00", null)];
  let report = estimatePayroll(input);
  assert.equal(report.estimate, "0");
  assert.equal(report.accruingEstimate, "17857");
  assert.equal(report.days[0].accruingAmount, "17857");
  input.now = time("2026-05-01", "13:30");
  report = estimatePayroll(input);
  assert.equal(report.accruingEstimate, "71429");
  input.now = time("2026-05-01", "14:00");
  assert.equal(estimatePayroll(input).accruingEstimate, "71429");
  input.now = time("2026-05-01", "23:59");
  assert.equal(estimatePayroll(input).accruingEstimate, "142857");
  input.now = time("2026-05-02", "00:00");
  report = estimatePayroll(input);
  assert.equal(report.accruingEstimate, "0");
  assert.equal(report.days[0].status, "MISSING_CLOCK_OUT");
  input.records[0] = punch("2026-05-01", "09:00", "18:00");
  report = estimatePayroll(input);
  assert.equal(report.estimate, "142857");
  assert.equal(report.accruingEstimate, report.estimate);
});

test("preview unions closed work, repeated open punches and paid leave without duplication", () => {
  const input = calendar();
  input.now = time("2026-05-01", "12:00");
  input.records = [
    punch("2026-05-01", "09:00", "10:00"),
    punch("2026-05-01", "10:00", null),
    punch("2026-05-01", "10:30", null),
  ];
  let report = estimatePayroll(input);
  assert.equal(report.estimate, "17857");
  assert.equal(report.accruingEstimate, "53571");
  input.leaves = [
    {
      id: "paid",
      from: time("2026-05-01", "11:00"),
      to: time("2026-05-01", "12:00"),
      leaveCategory: "PERSONAL",
      leavePay: "PAID",
      note: "",
    },
  ];
  report = estimatePayroll(input);
  assert.equal(report.estimate, "35714");
  assert.equal(report.accruingEstimate, "53571");
});
