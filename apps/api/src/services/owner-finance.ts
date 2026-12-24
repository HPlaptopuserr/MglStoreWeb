import { Prisma } from "@mgl/database";
import {
  financeAmountKeys,
  financeAmountLabels,
  type FinanceLine,
  type OrganizationFinanceReport,
} from "@mgl/types";
import {
  FinanceInputError,
  readFinanceSalesRange,
  readOrganizationFinance,
} from "./organization-finance";

import { readContractSalaryBudget } from "./contract-salary-budget";

type Client = Prisma.TransactionClient;
type PlanData = {
  annualTarget: string | null;
  dailyTargets: Record<string, string>;
};
type PlanUpdate = {
  version: number;
  annualTarget?: string | null;
  dailyTarget?: { date: string; amount: string | null };
};
const obj = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const fail = (message: string): never => {
  throw new FinanceInputError(400, message);
};
export function ownerFinanceYear(value: unknown) {
  if (typeof value !== "string" || !/^(20\d\d)$/.test(value))
    return fail("Жилийг 2000–2099 хооронд сонгоно уу.");
  return Number(value);
}
export function ownerFinanceDate(value: unknown, year: number) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return fail("Өдрийг YYYY-MM-DD хэлбэрээр сонгоно уу.");
  const date = new Date(`${value}T00:00:00Z`);
  if (
    !Number.isFinite(+date) ||
    date.toISOString().slice(0, 10) !== value ||
    date.getUTCFullYear() !== year
  )
    return fail("Сонгосон өдөр тайлангийн жилд багтах ёстой.");
  return value;
}
function amount(value: unknown) {
  if (value === null) return null;
  if (typeof value !== "string" || !/^\d{1,15}(\.\d{1,2})?$/.test(value))
    return fail(
      "Мөнгөн дүнг тэг буюу эерэг тоогоор, хоёр хүртэл аравтын оронтой оруулна уу.",
    );
  return new Prisma.Decimal(value).toFixed(2);
}
export function parseOwnerPlan(value: unknown, year: number): PlanUpdate {
  if (
    !obj(value) ||
    !Number.isSafeInteger(value.version) ||
    Number(value.version) < 0
  )
    return fail("Төлөвлөгөөний хувилбар буруу байна.");
  const update: PlanUpdate = { version: Number(value.version) };
  if ("annualTarget" in value) update.annualTarget = amount(value.annualTarget);
  if ("dailyTarget" in value) {
    if (!obj(value.dailyTarget)) return fail("Өдрийн төлөвлөгөө буруу байна.");
    update.dailyTarget = {
      date: ownerFinanceDate(value.dailyTarget.date, year),
      amount: amount(value.dailyTarget.amount),
    };
  }
  if (!("annualTarget" in update) && !update.dailyTarget)
    return fail("Өөрчлөх төлөвлөгөөг оруулна уу.");
  return update;
}
async function plan(tx: Client, organizationId: string, year: number) {
  const row = await tx.organizationFinancePlan.findUnique({
    where: { organizationId_year: { organizationId, year } },
  });
  return {
    version: row?.version ?? 0,
    data: row
      ? (row.data as unknown as PlanData)
      : ({ annualTarget: null, dailyTargets: {} } as PlanData),
  };
}
export async function saveOwnerPlan(
  tx: Client,
  organizationId: string,
  year: number,
  userId: string,
  update: PlanUpdate,
) {
  const current = await plan(tx, organizationId, year);
  const conflict = () =>
    new FinanceInputError(
      409,
      "Төлөвлөгөө өөрчлөгдсөн байна. Дахин ачаална уу.",
    );
  if (current.version !== update.version) throw conflict();
  const data: PlanData = {
    annualTarget:
      update.annualTarget !== undefined
        ? update.annualTarget
        : current.data.annualTarget,
    dailyTargets: { ...current.data.dailyTargets },
  };
  if (update.dailyTarget) {
    if (update.dailyTarget.amount === null)
      delete data.dailyTargets[update.dailyTarget.date];
    else data.dailyTargets[update.dailyTarget.date] = update.dailyTarget.amount;
  }
  if (current.version === 0) {
    const inserted = await tx.organizationFinancePlan.createMany({
      data: [{ organizationId, year, data, updatedById: userId }],
      skipDuplicates: true,
    });
    if (inserted.count !== 1) throw conflict();
  } else {
    const changed = await tx.organizationFinancePlan.updateMany({
      where: { organizationId, year, version: current.version },
      data: { data, updatedById: userId, version: { increment: 1 } },
    });
    if (changed.count !== 1) throw conflict();
  }
}
export function compareFinanceTarget(actual: string, target: string | null) {
  const a = new Prisma.Decimal(actual);
  const t = target === null ? null : new Prisma.Decimal(target);
  return {
    actual: a.toFixed(2),
    target,
    difference: t === null ? null : a.minus(t).toFixed(2),
    percent: t?.gt(0) ? a.mul(100).div(t).toFixed(2) : null,
  };
}
export function summarizeOwnerYear(reports: OrganizationFinanceReport[]) {
  let income = new Prisma.Decimal(0),
    expenses = new Prisma.Decimal(0),
    uncostedPosLines = 0,
    uncostedOnlineOrders = 0;
  const categories = new Map<string, Prisma.Decimal>();
  const requiredMonths: string[] = [];
  const missingOnlineCostMonths: string[] = [];
  let hasData = false;
  for (const r of reports) {
    income = income.plus(r.income);
    expenses = expenses.plus(r.expenses);
    uncostedPosLines += r.uncostedPosLines;
    // Online orders have no immutable cost snapshot. Manual additional cost
    // cannot prove that every order has been costed.
    uncostedOnlineOrders += r.onlineOrderCount;
    if (r.onlineOrderCount > 0) missingOnlineCostMonths.push(r.month);
    const activity =
      new Prisma.Decimal(r.income).gt(0) ||
      new Prisma.Decimal(r.expenses).gt(0) ||
      r.result !== null ||
      r.salesCount > 0;
    hasData ||= activity;
    if (activity && r.result === null) requiredMonths.push(r.month);
    for (const line of r.expenseCategories)
      categories.set(
        line.label,
        (categories.get(line.label) ?? new Prisma.Decimal(0)).plus(line.amount),
      );
  }
  const result =
    hasData &&
    requiredMonths.length === 0 &&
    uncostedPosLines === 0 &&
    uncostedOnlineOrders === 0
      ? income.minus(expenses)
      : null;
  const lines: FinanceLine[] = [
    "Борлуулалтын өртөг",
    "Ажилчдын цалин",
    ...financeAmountKeys
      .filter((k) => k !== "otherIncome" && k !== "additionalCost")
      .map((k) => financeAmountLabels[k]),
  ].map((label) => ({
    label,
    amount: (categories.get(label) ?? new Prisma.Decimal(0)).toFixed(2),
  }));
  return {
    income: income.toFixed(2),
    expenses: expenses.toFixed(2),
    result: result?.toFixed(2) ?? null,
    status: !hasData
      ? "NO_DATA"
      : result === null
        ? "INCOMPLETE"
        : result.gt(0)
          ? "PROFIT"
          : result.lt(0)
            ? "LOSS"
            : "BREAK_EVEN",
    missingExpenseMonths: requiredMonths,
    uncostedPosLines,
    uncostedOnlineOrders,
    missingOnlineCostMonths,
    expenseCategories: lines,
  };
}
// Resolve each midnight separately so historical daylight-saving days keep
// the same Asia/Ulaanbaatar boundaries as the monthly accounting report.
export function ownerFinanceDayRange(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ulaanbaatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const midnight = (offset: number) => {
    const target = Date.UTC(year, month - 1, day + offset);
    let timestamp = target;
    for (let i = 0; i < 3; i++) {
      const parts = formatter.formatToParts(new Date(timestamp));
      const part = (type: string) =>
        Number(parts.find((p) => p.type === type)?.value);
      timestamp +=
        target -
        Date.UTC(
          part("year"),
          part("month") - 1,
          part("day"),
          part("hour"),
          part("minute"),
          part("second"),
        );
    }
    return new Date(timestamp);
  };
  return { from: midnight(0), to: midnight(1) };
}
/** Contractual monthly salary basis only; never a posted or annualized cost. */
async function readContractSalaryFund(
  tx: Client,
  organizationId: string,
  date: string,
) {
  const asOf = new Date(`${date}T00:00:00Z`);
  const members = await tx.organizationMember.findMany({
    where: {
      organizationId,
      isActive: true,
      deletedAt: null,
      user: { isActive: true, deletedAt: null },
      organization: { status: "ACTIVE", deletedAt: null },
      OR: [{ employmentEndedAt: null }, { employmentEndedAt: { gte: asOf } }],
    },
    select: { userId: true },
  });
  const contracts = members.length
    ? await tx.employmentContract.findMany({
        where: {
          organizationId,
          employeeUserId: { in: members.map((member) => member.userId) },
          state: "ACCEPTED",
          startsOn: { lte: asOf },
        },
        orderBy: [
          { startsOn: "desc" },
          { employeeSignedAt: { sort: "desc", nulls: "last" } },
          { id: "desc" },
        ],
        // Pick the latest started contract before checking its end date. An
        // expired replacement must not revive an older, overlapping contract.
        distinct: ["employeeUserId"],
        select: {
          employeeUserId: true,
          employeeName: true,
          endsOn: true,
          monthlySalary: true,
        },
      })
    : [];
  const employees = contracts
    .filter((contract) => !contract.endsOn || contract.endsOn >= asOf)
    .map((contract) => ({
      userId: contract.employeeUserId,
      name: contract.employeeName.trim() || "Ажилтан",
      monthlySalary: contract.monthlySalary.toFixed(2),
    }))
    .sort(
      (left, right) =>
        left.name.localeCompare(right.name) ||
        left.userId.localeCompare(right.userId),
    );
  return {
    asOf: date,
    employeeCount: employees.length,
    monthlyBaseSalary: employees
      .reduce(
        (sum, employee) => sum.plus(employee.monthlySalary),
        new Prisma.Decimal(0),
      )
      .toFixed(2),
    employees,
  };
}

export async function readOwnerFinance(
  tx: Client,
  organizationId: string,
  year: number,
  date: string,
) {
  const { from, to } = ownerFinanceDayRange(date);
  // A bounded twelve-month snapshot reuses the existing accounting definitions.
  const [months, daily, saved, contractSalaryFund, contractSalaryBudget] =
    await Promise.all([
      Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          readOrganizationFinance(
            tx,
            organizationId,
            `${year}-${String(i + 1).padStart(2, "0")}`,
          ),
        ),
      ),
      readFinanceSalesRange(tx, organizationId, { from, to }),
      plan(tx, organizationId, year),
      readContractSalaryFund(tx, organizationId, date),
      readContractSalaryBudget(tx, organizationId, year),
    ]);
  const annual = summarizeOwnerYear(months.map((m) => m.report));
  const income = new Prisma.Decimal(daily.pos._sum.grandTotal ?? 0)
    .plus(daily.online.amount)
    .toFixed(2);
  const monthly = months[Number(date.slice(5, 7)) - 1];
  return {
    organizationId,
    year,
    date,
    contractSalaryFund,
    contractSalaryBudget,
    version: saved.version,
    plan: saved.data,
    annual: {
      ...annual,
      comparison: compareFinanceTarget(annual.income, saved.data.annualTarget),
    },
    day: {
      income,
      salesCount: daily.pos._count + daily.online.count,
      comparison: compareFinanceTarget(
        income,
        saved.data.dailyTargets[date] ?? null,
      ),
      note: "POS болон төлөгдсөн онлайн захиалга. Сарын бусад орлогыг өдөрт хуваарилаагүй.",
    },
    months: months.map((m) => ({
      month: m.report.month,
      income: m.report.income,
      expenses: m.report.expenses,
      result: summarizeOwnerYear([m.report]).result,
    })),
    selectedMonth: {
      month: monthly.report.month,
      version: monthly.version,
      amounts: monthly.inputs.amounts,
      payroll: monthly.report.payroll,
    },
  };
}
