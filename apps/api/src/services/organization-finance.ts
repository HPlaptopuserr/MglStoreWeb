import { Prisma } from "@mgl/database";
import { lockPayrollMonth } from "./payroll-month-lock";
import {
  emptyFinanceAmounts,
  financeAmountKeys,
  financeAmountLabels,
  optionalFinanceAmountKeys,
  supplyMonthUtcRange,
  type FinanceAmounts,
  type FinanceEmployee,
  type FinanceInputs,
  type FinanceLine,
  type MonthlySalary,
  type OrganizationFinanceReport,
} from "@mgl/types";

type Client = Prisma.TransactionClient;
type SalaryInput = Pick<MonthlySalary, "memberId" | "amount">;
type FinanceDraft = {
  amounts: FinanceAmounts;
  salaries: SalaryInput[];
  providedOptionalAmounts: readonly (typeof optionalFinanceAmountKeys)[number][];
};

export class FinanceInputError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function money(value: unknown): string {
  if (typeof value !== "string" || !/^\d{1,15}(\.\d{1,2})?$/.test(value))
    throw new FinanceInputError(
      400,
      "Мөнгөн дүнг эерэг тоо эсвэл тэгээр, хоёр хүртэл аравтын оронтой оруулна уу.",
    );
  return new Prisma.Decimal(value).toFixed(2);
}

function parseDraft(value: unknown): FinanceDraft {
  if (
    !record(value) ||
    !record(value.amounts) ||
    !Array.isArray(value.salaries)
  )
    throw new FinanceInputError(
      400,
      "Сарын орлого, зардал, цалингийн мэдээлэл дутуу байна.",
    );
  const amounts = emptyFinanceAmounts();
  for (const key of financeAmountKeys)
    amounts[key] = money(
      optionalFinanceAmountKeys.some((optional) => optional === key) &&
        value.amounts[key] === undefined
        ? "0"
        : value.amounts[key],
    );
  const seen = new Set<string>();
  const salaries = value.salaries.map((row: unknown) => {
    if (
      !record(row) ||
      typeof row.memberId !== "string" ||
      !row.memberId ||
      seen.has(row.memberId)
    )
      throw new FinanceInputError(
        400,
        "Ажилтан сонгоно уу. Нэг ажилтны сарын цалинг нэг удаа бүртгэнэ.",
      );
    seen.add(row.memberId);
    return { memberId: row.memberId, amount: money(row.amount) };
  });
  const rawAmounts = value.amounts;
  return {
    amounts,
    salaries,
    providedOptionalAmounts: optionalFinanceAmountKeys.filter(
      (key) => rawAmounts[key] !== undefined,
    ),
  };
}

export function parseFinanceUpdate(value: unknown) {
  if (
    !record(value) ||
    typeof value.version !== "number" ||
    !Number.isSafeInteger(value.version) ||
    value.version < 0
  )
    throw new FinanceInputError(400, "Тайлангийн хувилбар буруу байна.");
  return { version: value.version, inputs: parseDraft(value.inputs) };
}

async function readFinanceMonth(
  tx: Client,
  organizationId: string,
  month: string,
) {
  const row = await tx.organizationFinanceMonth.findUnique({
    where: { organizationId_month: { organizationId, month } },
  });
  // This document is written atomically by saveFinanceMonth, including name
  // snapshots so past salaries survive employee renames and departures.
  const inputs = row
    ? (row.data as unknown as FinanceInputs)
    : { amounts: emptyFinanceAmounts(), salaries: [] };
  return {
    inputs: {
      ...inputs,
      amounts: { ...emptyFinanceAmounts(), ...inputs.amounts },
    },
    version: row?.version ?? 0,
  };
}

async function monthEmployees(
  tx: Client,
  organizationId: string,
  month: string,
): Promise<FinanceEmployee[]> {
  const { from, to } = supplyMonthUtcRange(month);
  const members = await tx.organizationMember.findMany({
    where: {
      organizationId,
      createdAt: { lt: to },
      OR: [{ deletedAt: null }, { deletedAt: { gte: from } }],
    },
    select: {
      id: true,
      workforceDisplayName: true,
      user: {
        select: { email: true, profile: { select: { fullName: true } } },
      },
    },
  });
  return members
    .map((m) => ({
      memberId: m.id,
      name:
        m.workforceDisplayName ||
        m.user.profile?.fullName ||
        m.user.email ||
        "Нэргүй ажилтан",
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "mn"));
}

export async function saveFinanceMonth(
  tx: Client,
  organizationId: string,
  month: string,
  updatedById: string,
  update: ReturnType<typeof parseFinanceUpdate>,
) {
  await lockPayrollMonth(tx, organizationId, month);
  const previous = await readFinanceMonth(tx, organizationId, month);
  const conflict = () =>
    new FinanceInputError(
      409,
      "Энэ сарын мэдээлэл өөрчлөгдсөн байна. Дахин ачаална уу.",
    );
  if (previous.version !== update.version) throw conflict();
  const employees = await monthEmployees(tx, organizationId, month);
  const names = new Map(
    [...employees, ...previous.inputs.salaries].map((e) => [
      e.memberId,
      e.name,
    ]),
  );
  const salaries = update.inputs.salaries.map((row) => {
    const name = names.get(row.memberId);
    if (!name)
      throw new FinanceInputError(
        400,
        "Сонгосон ажилтан энэ байгууллагын тухайн сарын бүртгэлд байхгүй.",
      );
    return { ...row, name };
  });
  const amounts = { ...update.inputs.amounts };
  for (const key of optionalFinanceAmountKeys)
    if (!update.inputs.providedOptionalAmounts.includes(key))
      amounts[key] = previous.inputs.amounts[key];
  const posted = await tx.employeePayrollRecord.findMany({
    where: { organizationId, month },
    select: { memberId: true, employeeUserId: true },
  });
  if (posted.length) {
    if (
      new Prisma.Decimal(amounts.bonuses).gt(0) ||
      new Prisma.Decimal(amounts.employerInsurance).gt(0)
    )
      throw new FinanceInputError(
        409,
        "Профайлаас бүртгэсэн цалин байгаа тул нийт урамшуулал, НДШ-ийг давхар гараар оруулахгүй. Ажилтны сарын тохиргооноос засна уу.",
      );
    const members = await tx.organizationMember.findMany({
      where: { organizationId, id: { in: salaries.map((s) => s.memberId) } },
      select: { id: true, userId: true },
    });
    const users = new Map(members.map((m) => [m.id, m.userId]));
    if (
      salaries.some(
        (s) =>
          !users.has(s.memberId) ||
          posted.some(
            (p) =>
              p.memberId === s.memberId ||
              p.employeeUserId === users.get(s.memberId),
          ),
      )
    )
      throw new FinanceInputError(
        409,
        "Энэ ажилтны сарын цалин профайлаас бүртгэгдсэн эсвэл хуучин ажилтны харьяалал тодорхойгүй байна. Давхар бүртгэхгүй.",
      );
  }
  const data = { amounts, salaries };
  if (update.version === 0) {
    const created = await tx.organizationFinanceMonth.createMany({
      data: [{ organizationId, month, updatedById, data }],
      skipDuplicates: true,
    });
    if (!created.count) throw conflict();
  } else {
    const changed = await tx.organizationFinanceMonth.updateMany({
      where: { organizationId, month, version: update.version },
      data: { data, updatedById, version: { increment: 1 } },
    });
    if (!changed.count) throw conflict();
  }
}

export async function readFinanceSalesRange(
  tx: Client,
  organizationId: string,
  { from, to }: { from: Date; to: Date },
) {
  const posWhere = {
    organizationId,
    status: "COMPLETED",
    createdAt: { gte: from, lt: to },
  } as const;
  const [pos, costs, [online]] = await Promise.all([
    tx.posSale.aggregate({
      where: posWhere,
      _sum: { grandTotal: true },
      _count: true,
    }),
    tx.posSaleLine.aggregate({
      where: { sale: posWhere },
      _sum: { costTotal: true },
      _count: { _all: true, costTotal: true },
    }),
    // Count the order once, even if the provider retried. Older paid orders
    // without a dated payment use their order date.
    tx.$queryRaw<Array<{ amount: Prisma.Decimal; count: number }>>`
      SELECT COALESCE(SUM(o.total), 0) AS amount, COUNT(*)::int AS count
      FROM "Order" o
      CROSS JOIN LATERAL (
        SELECT COALESCE(MIN(p."paidAt"), o."createdAt") AS settled
        FROM "PaymentAttempt" p WHERE p."orderId" = o.id AND p.status = 'PAID'
      ) payment
      WHERE o."organizationId" = ${organizationId} AND o."deletedAt" IS NULL
        AND o."paymentStatus" = 'PAID' AND o.status <> 'CANCELLED'
        AND payment.settled >= (${from}::timestamptz AT TIME ZONE 'UTC')
        AND payment.settled < (${to}::timestamptz AT TIME ZONE 'UTC')`,
  ]);
  return { pos, costs, online };
}

function sum(lines: FinanceLine[]) {
  return lines.reduce(
    (total, line) => total.plus(line.amount),
    new Prisma.Decimal(0),
  );
}

export async function readOrganizationFinance(
  tx: Client,
  organizationId: string,
  month: string,
) {
  const [{ inputs, version }, { pos, costs, online }, posted] =
    await Promise.all([
      readFinanceMonth(tx, organizationId, month),
      readFinanceSalesRange(tx, organizationId, supplyMonthUtcRange(month)),
      tx.employeePayrollRecord.findMany({
        where: { organizationId, month },
        select: {
          memberId: true,
          employeeName: true,
          salary: true,
          contractBonus: true,
          additionalBonus: true,
          employerInsurance: true,
        },
      }),
    ]);
  const amounts = { ...inputs.amounts };
  const salaries = [
    ...inputs.salaries,
    ...posted.map((p) => ({
      memberId: p.memberId,
      name: p.employeeName,
      amount: p.salary.toFixed(2),
    })),
  ];
  for (const row of posted) {
    amounts.bonuses = new Prisma.Decimal(amounts.bonuses)
      .plus(row.contractBonus)
      .plus(row.additionalBonus)
      .toFixed(2);
    amounts.employerInsurance = new Prisma.Decimal(amounts.employerInsurance)
      .plus(row.employerInsurance)
      .toFixed(2);
  }
  const payroll = salaries.reduce(
    (total, row) => total.plus(row.amount),
    new Prisma.Decimal(0),
  );
  const incomeSources = [
    {
      label: "POS борлуулалт",
      amount: pos._sum.grandTotal?.toFixed(2) ?? "0.00",
    },
    { label: "Төлөгдсөн онлайн захиалга", amount: online.amount.toFixed(2) },
    { label: financeAmountLabels.otherIncome, amount: amounts.otherIncome },
  ];
  const cost = new Prisma.Decimal(amounts.additionalCost).plus(
    costs._sum.costTotal ?? 0,
  );
  const expenseCategories = [
    { label: "Борлуулалтын өртөг", amount: cost.toFixed(2) },
    { label: "Ажилчдын цалин", amount: payroll.toFixed(2) },
    ...financeAmountKeys
      .filter((key) => key !== "otherIncome" && key !== "additionalCost")
      .map((key) => ({
        label: financeAmountLabels[key],
        amount: amounts[key],
      })),
  ]
    .filter((line) => new Prisma.Decimal(line.amount).gt(0))
    .sort((a, b) => new Prisma.Decimal(b.amount).cmp(a.amount));
  const income = sum(incomeSources);
  const expenses = sum(expenseCategories);
  const report: OrganizationFinanceReport = {
    organizationId,
    month,
    salesCount: pos._count + online.count,
    onlineOrderCount: online.count,
    uncostedPosLines: costs._count._all - costs._count.costTotal,
    incomeSources,
    expenseCategories,
    salaries,
    income: income.toFixed(2),
    expenses: expenses.toFixed(2),
    payroll: payroll.toFixed(2),
    result: version > 0 ? income.minus(expenses).toFixed(2) : null,
  };
  return { inputs, version, report };
}

export async function readFinanceEditor(
  tx: Client,
  organizationId: string,
  month: string,
) {
  const [data, employees] = await Promise.all([
    readOrganizationFinance(tx, organizationId, month),
    monthEmployees(tx, organizationId, month),
  ]);
  return { ...data, employees };
}
