import { Prisma } from "@mgl/database";
import {
  calculateWorkforce,
  daysBetween,
  unionMilliseconds,
  unionMinutes,
  wallNow,
  wallToInstant,
} from "../workforce/calculation";
import { dayMs, dateKey, monthBounds, type BaseShift } from "./calendar";

type Interval = [number, number];
type CalcInput = Parameters<typeof calculateWorkforce>[0];
type Shift = CalcInput["shifts"][number];
type Leave = {
  id: string;
  from: Date;
  to: Date;
  leaveCategory: string | null;
  leavePay: string | null;
  note: string;
};
type Rate = {
  id: string;
  startsOn: Date;
  endsOn: Date | null;
  monthlySalary: Prisma.Decimal;
  baseShift: BaseShift;
};

function duration(date: string, shift: BaseShift, timeZone: string) {
  const day = Date.parse(date + "T00:00:00Z");
  const start = wallToInstant(
    new Date(day + shift.startMinute * 60000),
    timeZone,
  );
  const end = wallToInstant(
    new Date(
      day +
        (shift.endMinute + (shift.endMinute <= shift.startMinute ? 1440 : 0)) *
          60000,
    ),
    timeZone,
  );
  return Math.max(0, (+end - +start) / 60000 - shift.breakMinutes);
}
function matchingShift(
  date: string,
  assignments: CalcInput["assignments"],
  shifts: Map<string, Shift>,
  fallback?: BaseShift,
) {
  const weekday = new Date(date + "T00:00:00Z").getUTCDay();
  const covering = assignments.filter((a) => a.from <= date && a.to >= date);
  for (const a of covering) {
    const shift = shifts.get(a.shiftId);
    if (shift?.weekdays.includes(weekday)) return shift;
  }
  return !covering.length && fallback?.weekdays.includes(weekday)
    ? fallback
    : null;
}
// The normal hourly base excludes the mid-shift break and hours outside the shift.
function normalMs(intervals: Interval[], windows: Interval[]) {
  return unionMilliseconds(
    intervals.flatMap(([a, b]) =>
      windows.map(([s, e]) => [Math.max(a, s), Math.min(b, e)] as Interval),
    ),
  );
}
type DayCounter = {
  date: string;
  asOf: string;
  timeZone: string;
  clockInLocal: string;
  clockOutLocal: string | null;
  open: boolean;
  phase:
    | "WORKING"
    | "BREAK"
    | "WAITING"
    | "ENDED"
    | "CLOSED"
    | "MISSING_CLOCK_OUT";
  monthDays: number;
  plannedMinutes: number;
  monthlySalary: string;
  workedMs: number;
  windows: { start: string; end: string }[];
};

export function estimatePayroll(input: {
  month: string;
  now: Date;
  timeZone: string;
  lateGraceMinutes: number;
  employee: CalcInput["employees"][number];
  rates: Rate[];
  shifts: Shift[];
  assignments: CalcInput["assignments"];
  records: CalcInput["records"];
  leaves: Leave[];
  overtime: CalcInput["requests"];
}) {
  const { month, first, last } = monthBounds(input.month);
  const days = daysBetween(dateKey(first), dateKey(last));
  const today = dateKey(wallNow(input.timeZone, input.now));
  const { employee, rates, records, leaves, now } = input;
  const shiftMap = new Map(input.shifts.map((s) => [s.id, s]));
  // Rates arrive in increasing effective/signature order. An expired replacement does not revive an older agreement.
  const latest = (date: string) => {
    for (let i = rates.length - 1; i >= 0; i--)
      if (dateKey(rates[i].startsOn) <= date) return rates[i];
    return undefined;
  };
  const forDate = (date: string) => {
    const rate = latest(date);
    return rate && (!rate.endsOn || dateKey(rate.endsOn) >= date)
      ? rate
      : undefined;
  };
  // All days have the same base value. Stitch the actual rosters and effective workweeks across rate changes.
  const calendar = days.map((date) => {
    const base = latest(date) ?? rates[0];
    const shift = matchingShift(
      date,
      input.assignments,
      shiftMap,
      base?.baseShift,
    );
    return {
      date,
      shift,
      plan: shift ? duration(date, shift, input.timeZone) : 0,
    };
  });
  const monthDays = calendar.filter((d) => d.plan > 0).length;
  const monthMinutes = calendar.reduce((sum, d) => sum + d.plan, 0);
  const assignments = [...input.assignments],
    shifts = [...input.shifts];
  const padded = [
    dateKey(new Date(+first - dayMs)),
    ...days,
    dateKey(new Date(+last + dayMs)),
  ];
  // Only uncovered dates inherit the signed contract schedule. Rostered days off remain days off.
  for (const rate of rates)
    shifts.push({
      ...rate.baseShift,
      id: "contract/" + rate.id,
      name: "Гэрээний хуваарь",
    });
  for (const date of padded) {
    const rate = forDate(date);
    if (rate && !input.assignments.some((a) => a.from <= date && a.to >= date))
      assignments.push({
        from: date,
        to: date,
        userId: employee.userId,
        shiftId: "contract/" + rate.id,
      });
  }
  const requests: CalcInput["requests"] = [
    ...input.overtime,
    ...leaves.map((l) => ({
      kind: "LEAVE" as const,
      state: "APPROVED" as const,
      userId: employee.userId,
      from: l.from.toISOString(),
      to: l.to.toISOString(),
    })),
  ];
  const rows = calculateWorkforce({
    days: padded,
    employees: [employee],
    assignments,
    shifts,
    records,
    requests,
    policy: {
      timeZone: input.timeZone,
      lateGraceMinutes: input.lateGraceMinutes,
    },
    now,
  });
  const attendance = new Map(rows.map((row) => [row.date, row]));
  const byId = new Map(records.map((r) => [r.id, r]));
  // Keep off-shift punches that did not belong to any nearby rostered shift.
  const matched = new Set(rows.flatMap((row) => row.recordIds));
  const extraByDate = new Map<string, CalcInput["records"]>();
  for (const record of records)
    if (!matched.has(record.id)) {
      const date = dateKey(wallNow(input.timeZone, new Date(record.clockIn)));
      const others = extraByDate.get(date) ?? [];
      others.push(record);
      extraByDate.set(date, others);
    }
  let accrued = new Prisma.Decimal(0);
  let accruing = new Prisma.Decimal(0);
  const totals = {
    scheduledDays: 0,
    scheduledMinutes: 0,
    presentDays: 0,
    absentDays: 0,
    leaveDays: 0,
    workedMinutes: 0,
    eligibleDays: 0,
    punctualFullDays: 0,
    lateDays: 0,
    shortDays: 0,
    payableMinutes: 0,
    paidLeaveMinutes: 0,
    unpaidLeaveMinutes: 0,
    reviewLeaveMinutes: 0,
    openDays: 0,
    extraMinutes: 0,
    approvedOvertimeMinutes: 0,
  };
  let covered = false;
  let attendanceUnits = 0;
  let counter: DayCounter | null = null;
  const clockLabel = (value: string | null | undefined) =>
    value
      ? wallNow(input.timeZone, new Date(value)).toISOString().slice(11, 16)
      : null;
  const daily = calendar.map(({ date, shift, plan }) => {
    const rate = forDate(date);
    totals.scheduledDays += Number(plan > 0);
    totals.scheduledMinutes += plan;
    if (rate) covered = true;
    const row = attendance.get(date);
    const day = new Date(date + "T00:00:00Z");
    const dayStart = +wallToInstant(day, input.timeZone),
      dayEnd = +wallToInstant(new Date(+day + dayMs), input.timeZone);
    const start = row?.scheduledStart
      ? Date.parse(row.scheduledStart)
      : dayStart;
    const end = row?.scheduledEnd ? Date.parse(row.scheduledEnd) : dayEnd;
    const activeLeaves = leaves.filter((l) => +l.from < end && +l.to > start);
    const dayRecords = row
      ? [
          ...row.recordIds.map((id) => byId.get(id)!),
          ...(extraByDate.get(date) ?? []),
        ]
      : [];
    dayRecords.sort((a, b) => a.clockIn.localeCompare(b.clockIn));
    const firstIn = dayRecords[0]?.clockIn ?? null;
    const lastOut =
      dayRecords.length && dayRecords.every((r) => r.clockOut)
        ? new Date(
            Math.max(...dayRecords.map((r) => Date.parse(r.clockOut!))),
          ).toISOString()
        : null;
    const closed: Interval[] = dayRecords
      .filter((r) => r.clockOut)
      .map((r) => [
        Date.parse(r.clockIn),
        Math.min(Date.parse(r.clockOut!), +now),
      ]);
    const open = dayRecords.some((r) => !r.clockOut);
    const cutoff = (clockIn: string) => {
      const localDay = dateKey(wallNow(input.timeZone, new Date(clockIn)));
      return +wallToInstant(
        new Date(Date.parse(`${localDay}T00:00:00Z`) + dayMs),
        input.timeZone,
      );
    };
    const missingClockOut = dayRecords.some(
      (r) => !r.clockOut && +now >= cutoff(r.clockIn),
    );
    const running = dayRecords.some(
      (r) => !r.clockOut && +now < cutoff(r.clockIn),
    );
    const breakMs = (shift?.breakMinutes ?? 0) * 60_000;
    const mid = start + (end - start - breakMs) / 2;
    const regular: Interval[] = row?.scheduledStart
      ? [
          [start, mid],
          [mid + breakMs, end],
        ]
      : [];
    const windows: Interval[] = regular.map(([a, b]) => [a, Math.min(b, +now)]);
    const paid: Interval[] = [],
      unpaid: Interval[] = [],
      review: Interval[] = [];
    for (const l of activeLeaves)
      (l.leavePay === "PAID"
        ? paid
        : l.leavePay === "UNPAID"
          ? unpaid
          : review
      ).push([+l.from, +l.to]);
    const minutes = (ms: number) => Math.floor(ms / 60000);
    const workedRegularMs = normalMs(closed, windows);
    const payableMs = normalMs([...closed, ...paid], windows);
    const workedRegular = minutes(workedRegularMs),
      payableMinutes = minutes(payableMs);
    const paidLeaveMinutes = minutes(payableMs - workedRegularMs);
    const unpaidLeaveMinutes = minutes(
      normalMs([...closed, ...unpaid], windows) - workedRegularMs,
    );
    const reviewLeaveMinutes = minutes(
      normalMs([...closed, ...review], windows) - workedRegularMs,
    );
    const denom = rate ? monthDays : 0;
    const dayRate = rate && denom ? rate.monthlySalary.div(denom) : null;
    const amount =
      dayRate && plan && row?.scheduledStart
        ? dayRate.mul(payableMs).div(plan * 60000)
        : null;
    if (
      rate &&
      denom &&
      plan &&
      firstIn &&
      row?.scheduledStart &&
      (date === today ||
        (date < today &&
          dateKey(wallNow(input.timeZone, new Date(end))) === today))
    ) {
      const punches: Interval[] = dayRecords.map((r) => [
        Date.parse(r.clockIn),
        r.clockOut
          ? Math.min(Date.parse(r.clockOut), +now)
          : Math.min(+now, cutoff(r.clockIn)),
      ]);
      const active = regular.some(([a, b]) => a <= +now && +now < b);
      const lastCutoff = Math.max(
        ...dayRecords.filter((r) => !r.clockOut).map((r) => cutoff(r.clockIn)),
      );
      const remaining = running
        ? regular
            .filter(([, b]) => Math.min(b, lastCutoff) > +now)
            .map(([a, b]) => ({
              start: new Date(Math.max(a, +now)).toISOString(),
              end: new Date(Math.min(b, lastCutoff)).toISOString(),
            }))
        : [];
      counter = {
        date,
        asOf: now.toISOString(),
        timeZone: input.timeZone,
        clockInLocal: clockLabel(firstIn)!,
        clockOutLocal: clockLabel(lastOut),
        open: running,
        phase:
          missingClockOut && !running
            ? "MISSING_CLOCK_OUT"
            : !open
              ? "CLOSED"
              : +now < start
                ? "WAITING"
                : +now >= end
                  ? "ENDED"
                  : active
                    ? "WORKING"
                    : "BREAK",
        monthDays: denom,
        plannedMinutes: plan,
        monthlySalary: rate.monthlySalary.toString(),
        workedMs: normalMs(punches, windows),
        windows: remaining,
      };
    }
    // Preview only still-running punches. Closed payroll remains unchanged;
    // stale missing checkouts require an approved correction before payment.
    const livePunches: Interval[] = dayRecords
      .filter((r) => !r.clockOut && +now < cutoff(r.clockIn))
      .map((r) => [Date.parse(r.clockIn), +now]);
    const accruingPayableMs = normalMs(
      [...closed, ...livePunches, ...paid],
      windows,
    );
    const accruingAmount =
      dayRate && plan && row?.scheduledStart
        ? dayRate.mul(accruingPayableMs).div(plan * 60000)
        : null;
    if (amount) accrued = accrued.plus(amount);
    if (accruingAmount) accruing = accruing.plus(accruingAmount);
    const future = date > today;
    const present = !future && dayRecords.length > 0;
    const absent =
      !future &&
      !!row?.scheduledEnd &&
      +now >= end &&
      row.plannedMinutes > 0 &&
      workedRegularMs === 0 &&
      !open;
    const extraMinutes = Math.max(
      0,
      unionMinutes(closed) -
        (shift && row?.scheduledStart
          ? unionMinutes(
              closed.map(([a, b]) => [Math.max(a, start), Math.min(b, end)]),
            )
          : 0),
    );
    // Open punches are visible, but a forgotten clock-out cannot earn an entire day or inflate hours.
    const workedMinutes =
      unionMinutes(closed) -
      (shift && row?.scheduledStart
        ? unionMinutes(
            closed.map(([a, b]) => [
              Math.max(a, mid),
              Math.min(b, mid + breakMs),
            ]),
          )
        : 0);
    const eligible = plan > 0 && !!row?.scheduledEnd && +now >= end;
    const attendancePercent = eligible
      ? Math.round((10000 * workedRegular) / plan) / 100
      : null;
    if (eligible) {
      totals.eligibleDays++;
      attendanceUnits += workedRegular / plan;
      totals.punctualFullDays += Number(
        !open && workedRegular === plan && row.lateMinutes === 0,
      );
      totals.shortDays += Number(!open && present && workedRegular < plan);
    }
    totals.lateDays += Number((row?.lateMinutes ?? 0) > 0 && present);
    totals.presentDays += Number(present);
    totals.absentDays += Number(absent);
    totals.leaveDays += Number(
      !future && activeLeaves.length > 0 && !!row && plan > 0,
    );
    totals.workedMinutes += workedMinutes;
    totals.payableMinutes += rate ? payableMinutes : 0;
    totals.paidLeaveMinutes += paidLeaveMinutes;
    totals.unpaidLeaveMinutes += unpaidLeaveMinutes;
    totals.reviewLeaveMinutes += reviewLeaveMinutes;
    totals.openDays += Number(open);
    totals.extraMinutes += extraMinutes;
    const overtime: Interval[] = [];
    for (const r of input.overtime)
      for (const [a, b] of closed) {
        const s = Math.max(a, Date.parse(r.from)),
          e = Math.min(b, Date.parse(r.to));
        if (row?.scheduledStart)
          overtime.push([s, Math.min(e, start)], [Math.max(s, end), e]);
        else overtime.push([s, e]);
      }
    totals.approvedOvertimeMinutes += unionMinutes(overtime);
    const status = missingClockOut
      ? "MISSING_CLOCK_OUT"
      : open
        ? "OPEN"
        : present
          ? absent
            ? "OUTSIDE_SHIFT"
            : "PRESENT"
          : !row
            ? "OUTSIDE"
            : absent
              ? "ABSENT"
              : future
                ? "FUTURE"
                : activeLeaves.length && row.scheduledStart
                  ? "LEAVE"
                  : row.status;
    return {
      date,
      status,
      plannedMinutes: plan,
      workedMinutes,
      attendancePercent,
      lateMinutes: row?.lateMinutes ?? 0,
      clockIn: firstIn,
      clockOut: lastOut,
      clockInLocal: clockLabel(firstIn),
      clockOutLocal: clockLabel(lastOut),
      paidLeaveMinutes,
      unpaidLeaveMinutes,
      reviewLeaveMinutes,
      extraMinutes,
      payableMinutes: rate ? payableMinutes : 0,
      amount: amount?.toFixed(0) ?? null,
      accruingAmount: accruingAmount?.toFixed(0) ?? null,
      dayRate: dayRate?.toFixed(2) ?? null,
      monthlySalary: rate?.monthlySalary.toString() ?? null,
      leaves: activeLeaves.map((l) => ({
        id: l.id,
        category: l.leaveCategory,
        pay: l.leavePay,
        note: l.note,
      })),
    };
  });
  return {
    month,
    asOf: now.toISOString(),
    timeZone: input.timeZone,
    counter: counter as DayCounter | null,
    estimate:
      covered && totals.scheduledMinutes > 0 ? accrued.toFixed(0) : null,
    accruingEstimate:
      covered && totals.scheduledMinutes > 0 ? accruing.toFixed(0) : null,
    salaryRates: rates
      .filter((r) => daily.some((d) => forDate(d.date)?.id === r.id))
      .map((r) => ({
        contractId: r.id,
        monthlySalary: r.monthlySalary.toString(),
        startsOn: dateKey(r.startsOn),
        endsOn: r.endsOn ? dateKey(r.endsOn) : null,
        monthDays,
        monthMinutes,
      })),
    totals: {
      ...totals,
      attendancePercent: totals.eligibleDays
        ? Math.round((10000 * attendanceUnits) / totals.eligibleDays) / 100
        : null,
      punctualPercent: totals.eligibleDays
        ? Math.round((10000 * totals.punctualFullDays) / totals.eligibleDays) /
          100
        : null,
    },
    days: daily,
  };
}
