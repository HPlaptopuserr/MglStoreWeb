import { createHash } from "node:crypto";
import type { Request } from "express";
import { Prisma } from "@mgl/database";
import { contractScope, displayName, member } from "./access";
import { dateKey, monthBounds } from "./calendar";
import { monthlyPayrollFromClient } from "./payroll";
import { readContractBonusDefinitions } from "./contract-bonus";
import { wallNow } from "../workforce/calculation";
import { WorkforceError } from "../workforce/access";
import { lockPayrollMonth } from "../payroll-month-lock";
import { emptyFinanceAmounts, type FinanceInputs } from "@mgl/types";

type Client = Prisma.TransactionClient;
type RatePeriod = {
  fromMonth: string;
  ratePercent: string | null;
  minBase: string | null;
  maxBase: string | null;
  source: string | null;
};
type ContractAward = {
  contractId: string;
  decision: "AWARDED" | "NOT_AWARDED";
  amount: string;
  approvalNote: string;
};
type MonthlyBonus = {
  contractAwards: ContractAward[];
  additionalAmount: string;
  additionalReason: string;
};
type Settings = {
  schemaVersion: 1;
  ratePeriods: RatePeriod[];
  monthlyBonuses: Record<string, MonthlyBonus>;
};
const emptyBonus = (): MonthlyBonus => ({
  contractAwards: [],
  additionalAmount: "0.00",
  additionalReason: "",
});
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
function fail(message: string, status = 400): never {
  throw new WorkforceError(status, message);
}
function money(value: unknown): string {
  if (typeof value !== "string" || !/^\d{1,14}(\.\d{1,2})?$/.test(value))
    fail(
      "Мөнгөн дүнг эерэг тоо эсвэл тэгээр, хоёр хүртэл аравтын оронтой оруулна уу.",
    );
  return new Prisma.Decimal(value).toFixed(2, Prisma.Decimal.ROUND_HALF_UP);
}
function note(value: unknown, required = false): string {
  if (
    typeof value !== "string" ||
    value.trim().length > 2000 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value) ||
    (required && !value.trim())
  )
    fail(
      "Урамшууллын шийдвэр, нэмэлт дүнгийн тайлбарыг оруулна уу (2000 хүртэл тэмдэгт).",
    );
  return value.trim();
}
function version(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    fail("Мэдээллийн хувилбар буруу байна.");
  return value;
}
function parsePeriod(value: unknown): RatePeriod {
  if (!object(value)) fail("НДШ-ийн хувь, хүчинтэй сарыг шалгана уу.");
  const fromMonth = monthBounds(value.fromMonth).month;
  const ratePercent =
    value.ratePercent === null ? null : money(value.ratePercent);
  if (ratePercent !== null && new Prisma.Decimal(ratePercent).gt(100))
    fail("НДШ-ийн хувь 0–100 хооронд байна.");
  const bound = (v: unknown) => {
    if (v === null || v === undefined) return null;
    const parsed = money(v);
    if (new Prisma.Decimal(parsed).lte(0))
      fail("Шимтгэл тооцох суурийн хязгаар эерэг байна.");
    return parsed;
  };
  const minBase = bound(value.minBase),
    maxBase = bound(value.maxBase);
  if (
    minBase !== null &&
    maxBase !== null &&
    new Prisma.Decimal(minBase).gt(maxBase)
  )
    fail("Шимтгэлийн доод суурь дээд сууриас их байж болохгүй.");
  return {
    fromMonth,
    ratePercent,
    minBase,
    maxBase,
    source:
      value.source === undefined || value.source === null
        ? null
        : note(value.source),
  };
}
function parseBonus(value: unknown): MonthlyBonus {
  if (
    !object(value) ||
    !Array.isArray(value.contractAwards) ||
    value.contractAwards.length > 100
  )
    fail("Сарын урамшууллын мэдээлэл буруу байна.");
  const seen = new Set<string>();
  const contractAwards = value.contractAwards
    .map((award: unknown): ContractAward => {
      if (
        !object(award) ||
        typeof award.contractId !== "string" ||
        !award.contractId ||
        award.contractId.length > 100 ||
        seen.has(award.contractId) ||
        (award.decision !== "AWARDED" && award.decision !== "NOT_AWARDED")
      )
        fail("Гэрээний урамшуулал бүрд давхардаагүй шийдвэр оруулна уу.");
      seen.add(award.contractId);
      const amount = money(award.amount);
      if (
        award.decision === "AWARDED"
          ? new Prisma.Decimal(amount).lte(0)
          : new Prisma.Decimal(amount).gt(0)
      )
        fail("Олгох урамшуулал эерэг, олгохгүй шийдвэрийн дүн тэг байна.");
      return {
        contractId: award.contractId,
        decision: award.decision,
        amount,
        approvalNote: note(award.approvalNote, true),
      };
    })
    .sort((a, b) => a.contractId.localeCompare(b.contractId));
  const additionalAmount = money(value.additionalAmount);
  return {
    contractAwards,
    additionalAmount,
    additionalReason: note(
      value.additionalReason,
      new Prisma.Decimal(additionalAmount).gt(0),
    ),
  };
}
function settings(value: Prisma.JsonValue | undefined): Settings {
  if (value === undefined)
    return { schemaVersion: 1, ratePeriods: [], monthlyBonuses: {} };
  if (
    !object(value) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.ratePeriods) ||
    !object(value.monthlyBonuses)
  )
    fail("Цалингийн тохиргоог уншиж чадсангүй.", 500);
  return value as unknown as Settings;
}
function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
export async function compensationScope(req: Request, tx: Client) {
  const scope = await contractScope(req, tx, "payroll");
  if (scope.caller.role !== "OWNER" && scope.caller.role !== "GENERAL_DIRECTOR")
    fail("Цалин, НДШ тохируулах эрх хүрэлцэхгүй.", 403);
  const target = await member(tx, scope.organizationId, scope.employeeId);
  if (!target) fail("Идэвхтэй ажилтан олдсонгүй.", 404);
  return { scope, target };
}
type Scope = Awaited<ReturnType<typeof compensationScope>>;

/** Only payroll state relevant to this employee participates in the preview key. */
async function readManualPayrollState(
  tx: Client,
  context: Scope,
  month: string,
) {
  const { scope, target } = context;
  const row = await tx.organizationFinanceMonth.findUnique({
    where: {
      organizationId_month: { organizationId: scope.organizationId, month },
    },
    select: { data: true },
  });
  const inputs: FinanceInputs = row
    ? (row.data as unknown as FinanceInputs)
    : {
        amounts: emptyFinanceAmounts(),
        salaries: [],
      };
  const amounts = { ...emptyFinanceAmounts(), ...inputs.amounts };
  const members = inputs.salaries.length
    ? await tx.organizationMember.findMany({
        where: {
          organizationId: scope.organizationId,
          id: { in: inputs.salaries.map((s) => s.memberId) },
        },
        select: { id: true, userId: true },
      })
    : [];
  const users = new Map(members.map((m) => [m.id, m.userId]));
  const blockedSalaries = inputs.salaries
    .filter(
      (s) =>
        s.memberId === target.id ||
        users.get(s.memberId) === scope.employeeId ||
        !users.has(s.memberId),
    )
    .map((s) => ({
      memberId: s.memberId,
      userId: users.get(s.memberId) ?? null,
      amount: new Prisma.Decimal(s.amount).toFixed(2),
    }))
    .sort((a, b) => a.memberId.localeCompare(b.memberId));
  const conflicts: string[] = [];
  if (
    new Prisma.Decimal(amounts.bonuses).gt(0) ||
    new Prisma.Decimal(amounts.employerInsurance).gt(0)
  )
    conflicts.push(
      "Өмнөх нийт урамшуулал, НДШ-ийн бүртгэлийн эх сурвалжийг тулгаж нийцүүлсний дараа дахин тооцно уу. Давхар бүртгэхгүй.",
    );
  if (blockedSalaries.length)
    conflicts.push(
      "Энэ ажилтны эсвэл харьяалал нь тодорхойгүй хуучин цалин гараар бүртгэгдсэн байна. Сарын цалинг эхлээд тулгана уу.",
    );
  return {
    conflicts,
    basis: {
      blockedSalaries,
      bonuses: new Prisma.Decimal(amounts.bonuses).toFixed(2),
      employerInsurance: new Prisma.Decimal(amounts.employerInsurance).toFixed(
        2,
      ),
    },
  };
}

const recordViewSelect = {
  month: true,
  version: true,
  salary: true,
  contractBonus: true,
  additionalBonus: true,
  insuranceBase: true,
  ratePercent: true,
  employerInsurance: true,
  totalCost: true,
  sourceKey: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.EmployeePayrollRecordSelect;
type Posted = Prisma.EmployeePayrollRecordGetPayload<{
  select: typeof recordViewSelect;
}>;
function serializeRecord(row: Posted) {
  const totalBonus = row.contractBonus.plus(row.additionalBonus);
  return {
    month: row.month,
    version: row.version,
    earnedSalary: row.salary.toFixed(2),
    contractBonus: row.contractBonus.toFixed(2),
    additionalBonus: row.additionalBonus.toFixed(2),
    totalBonus: totalBonus.toFixed(2),
    grossBase: row.salary.plus(totalBonus).toFixed(2),
    insuranceBase: row.insuranceBase.toFixed(2),
    ratePercent: row.ratePercent.toFixed(2),
    employerInsurance: row.employerInsurance.toFixed(2),
    totalCost: row.totalCost.toFixed(2),
    sourceKey: row.sourceKey,
    recordedAt: row.updatedAt.toISOString(),
    recordedBy: row.updatedById,
  };
}
async function calculate(tx: Client, context: Scope, month: string, now: Date) {
  const { scope, target } = context;
  const row = await tx.employeePayrollSettings.findUnique({
    where: { memberId: target.id },
  });
  const data = settings(row?.data),
    settingsVersion = row?.version ?? 0;
  const bonus = data.monthlyBonuses[month] ?? emptyBonus();
  const [payroll, employment, manual] = await Promise.all([
    monthlyPayrollFromClient(tx, scope, month, now),
    tx.organizationMember.findUniqueOrThrow({
      where: { id: target.id },
      select: { employmentEndedAt: true },
    }),
    readManualPayrollState(tx, context, month),
  ]);
  const asOf = dateKey(wallNow(payroll.timeZone, now));
  const definitions = await readContractBonusDefinitions(tx, {
    organizationId: scope.organizationId,
    employeeId: scope.employeeId,
    month,
    asOf,
    employmentEndedAt: employment.employmentEndedAt,
  });
  const reasons: string[] = [...manual.conflicts];
  const warnings: string[] = [];
  if (payroll.totals.reviewLeaveMinutes > 0)
    reasons.push(
      "Чөлөөний цалинтай эсэхийг шийдвэрлэсний дараа цалин бүртгэнэ үү.",
    );
  if (payroll.days.some((d) => d.clockIn && !d.clockOut))
    warnings.push(
      "Гарах цаг дутуу нээлттэй бүртгэл цалинд ороогүй. Ирцийг тулгана уу.",
    );
  if (payroll.days.some((d) => d.extraMinutes > 0))
    warnings.push(
      "Илүү цагийн төлбөр автоматаар бодогдоогүй. Шаардлагатай нэмэлт дүнг тайлбартайгаар тусад нь шийдвэрлэнэ үү.",
    );
  if (payroll.estimate === null)
    reasons.push(
      payroll.contractMessage ??
        "Баталгаажуулсан гэрээний цалин тооцогдоогүй байна.",
    );
  if (month > asOf.slice(0, 7))
    reasons.push("Ирээдүйн сарын цалинг бүртгэх боломжгүй.");
  const period =
    [...data.ratePeriods].reverse().find((r) => r.fromMonth <= month) ?? null;
  if (!period || period.ratePercent === null)
    reasons.push(
      "Тухайн сард хүчинтэй ажил олгогчийн НДШ-ийн хувийг тохируулна уу.",
    );
  const definitionsById = new Map(definitions.map((d) => [d.contractId, d]));
  const awardsById = new Map(
    bonus.contractAwards.map((a) => [a.contractId, a]),
  );
  for (const definition of definitions) {
    if (
      new Prisma.Decimal(definition.amountMnt).gt(0) &&
      !awardsById.has(definition.contractId)
    )
      reasons.push("Гэрээний урамшууллыг хянаж шийдвэрлэнэ үү.");
  }
  for (const award of bonus.contractAwards) {
    const definition = definitionsById.get(award.contractId);
    if (
      !definition ||
      new Prisma.Decimal(award.amount).gt(definition.amountMnt)
    )
      reasons.push(
        "Гэрээний урамшууллын хүчинтэй нөхцөл эсвэл зөвшөөрсөн дүн өөрчлөгдсөн байна.",
      );
  }
  const contractBonus = bonus.contractAwards.reduce(
    (sum, a) => sum.plus(a.amount),
    new Prisma.Decimal(0),
  );
  const earnedSalary = new Prisma.Decimal(payroll.estimate ?? 0);
  const additionalBonus = new Prisma.Decimal(bonus.additionalAmount);
  const totalBonus = contractBonus.plus(additionalBonus),
    grossBase = earnedSalary.plus(totalBonus);
  let base = grossBase;
  if (period?.minBase !== null && period?.minBase !== undefined)
    base = Prisma.Decimal.max(base, period.minBase);
  if (period?.maxBase !== null && period?.maxBase !== undefined)
    base = Prisma.Decimal.min(base, period.maxBase);
  const insurance =
    period?.ratePercent === null || !period
      ? null
      : base
          .mul(period.ratePercent)
          .div(100)
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  // Exclude the live counter and accruing amounts. A snapshot only records closed-attendance salary.
  const basis = {
    organizationId: scope.organizationId,
    employeeId: scope.employeeId,
    settingsVersion,
    month,
    manualPayroll: manual.basis,
    ratePeriod: period,
    monthlyBonus: bonus,
    contractBonusDefinitions: definitions,
    earnedSalary: payroll.estimate,
    salaryRates: payroll.salaryRates,
    days: payroll.days.map((d) => ({
      date: d.date,
      clockIn: d.clockIn,
      clockOut: d.clockOut,
      amount: d.amount,
      plannedMinutes: d.plannedMinutes,
      payableMinutes: d.payableMinutes,
      paidLeaveMinutes: d.paidLeaveMinutes,
      unpaidLeaveMinutes: d.unpaidLeaveMinutes,
      reviewLeaveMinutes: d.reviewLeaveMinutes,
    })),
  };
  const sourceKey = createHash("sha256")
    .update(JSON.stringify(basis))
    .digest("hex");
  return {
    settings: data,
    manualConflicts: manual.conflicts,
    settingsVersion,
    bonus,
    definitions,
    basis,
    salarySources: payroll.salaryRates.map((r) => ({
      contractId: r.contractId,
      monthlySalary: money(r.monthlySalary),
      startsOn: r.startsOn,
      endsOn: r.endsOn,
    })),
    preview: {
      earnedSalary: payroll.estimate === null ? null : earnedSalary.toFixed(2),
      contractBonus: contractBonus.toFixed(2),
      additionalBonus: additionalBonus.toFixed(2),
      totalBonus: totalBonus.toFixed(2),
      grossBase: payroll.estimate === null ? null : grossBase.toFixed(2),
      insuranceBase: payroll.estimate === null ? null : base.toFixed(2),
      ratePercent: period?.ratePercent ?? null,
      employerInsurance:
        payroll.estimate === null ? null : (insurance?.toFixed(2) ?? null),
      totalCost:
        payroll.estimate === null || insurance === null
          ? null
          : grossBase.plus(insurance).toFixed(2),
      complete: reasons.length === 0,
      warnings,
      missingReasons: [...new Set(reasons)],
      sourceKey,
    },
  };
}
export async function readCompensation(
  tx: Client,
  context: Scope,
  value: unknown,
  now = new Date(),
) {
  const month = monthBounds(value).month;
  const { scope, target } = context;
  const [calculation, rows] = await Promise.all([
    calculate(tx, context, month, now),
    tx.employeePayrollRecord.findMany({
      where: {
        organizationId: scope.organizationId,
        employeeUserId: scope.employeeId,
        month: {
          gte: `${month.slice(0, 4)}-01`,
          lte: `${month.slice(0, 4)}-12`,
        },
      },
      select: recordViewSelect,
      orderBy: { month: "asc" },
    }),
  ]);
  const months = rows.map((r) => ({
    month: r.month,
    salary: r.salary.toFixed(2),
    contractBonus: r.contractBonus.toFixed(2),
    additionalBonus: r.additionalBonus.toFixed(2),
    employerInsurance: r.employerInsurance.toFixed(2),
    totalCost: r.totalCost.toFixed(2),
  }));
  const sum = (
    key:
      | "salary"
      | "contractBonus"
      | "additionalBonus"
      | "employerInsurance"
      | "totalCost",
  ) =>
    rows
      .reduce((total, r) => total.plus(r[key]), new Prisma.Decimal(0))
      .toFixed(2);
  const posted = rows.find((r) => r.month === month);
  return {
    organizationId: scope.organizationId,
    employeeId: scope.employeeId,
    memberId: target.id,
    employeeName: displayName(target) || target.user.email || "Ажилтан",
    month,
    version: calculation.settingsVersion,
    canEdit: true,
    ratePeriods: calculation.settings.ratePeriods,
    monthlyBonus: calculation.bonus,
    contractBonusDefinitions: calculation.definitions,
    salarySources: calculation.salarySources,
    preview: calculation.preview,
    record: posted ? serializeRecord(posted) : null,
    annualRecorded: {
      year: Number(month.slice(0, 4)),
      salary: sum("salary"),
      contractBonus: sum("contractBonus"),
      additionalBonus: sum("additionalBonus"),
      employerInsurance: sum("employerInsurance"),
      totalCost: sum("totalCost"),
      months,
    },
  };
}
export async function saveCompensation(
  tx: Client,
  context: Scope,
  value: unknown,
  actorId: string,
  now = new Date(),
) {
  if (!object(value)) fail("Цалингийн тохиргооны мэдээлэл буруу байна.");
  const expectedVersion = version(value.version),
    month = monthBounds(value.month).month;
  const bonus = parseBonus(value.monthlyBonus);
  const period =
    value.ratePeriod === undefined ? null : parsePeriod(value.ratePeriod);
  const { scope, target } = context;
  await lockPayrollMonth(tx, scope.organizationId, month);
  const previous = await tx.employeePayrollSettings.findUnique({
    where: { memberId: target.id },
  });
  if ((previous?.version ?? 0) !== expectedVersion)
    fail("Цалингийн тохиргоо өөрчлөгдсөн байна. Дахин ачаална уу.", 409);
  const data = settings(previous?.data);
  const next: Settings = {
    schemaVersion: 1,
    ratePeriods: period
      ? [
          ...data.ratePeriods.filter((r) => r.fromMonth !== period.fromMonth),
          period,
        ].sort((a, b) => a.fromMonth.localeCompare(b.fromMonth))
      : data.ratePeriods,
    monthlyBonuses: { ...data.monthlyBonuses, [month]: bonus },
  };
  if (
    next.ratePeriods.length > 240 ||
    Object.keys(next.monthlyBonuses).length > 1200
  )
    fail("Тохиргооны хугацааны хязгаар хэтэрсэн байна.");
  // Validate against effective signed definitions before persisting any award.
  const current = await calculate(tx, context, month, now);
  const definitions = new Map(
    current.definitions.map((d) => [d.contractId, d]),
  );
  for (const award of bonus.contractAwards) {
    const definition = definitions.get(award.contractId);
    if (
      !definition ||
      new Prisma.Decimal(award.amount).gt(definition.amountMnt)
    )
      fail(
        "Урамшууллыг зөвхөн тухайн сард хүчинтэй гэрээний тогтсон дүнгийн хүрээнд шийдвэрлэнэ.",
      );
  }
  if (previous) {
    const changed = await tx.employeePayrollSettings.updateMany({
      where: { memberId: target.id, version: expectedVersion },
      data: {
        data: json(next),
        version: { increment: 1 },
        updatedById: actorId,
      },
    });
    if (!changed.count)
      fail("Цалингийн тохиргоо зэрэг өөрчлөгдсөн байна.", 409);
  } else {
    await tx.employeePayrollSettings.create({
      data: { memberId: target.id, data: json(next), updatedById: actorId },
    });
  }
  await tx.privatePayrollAudit.create({
    data: {
      organizationId: scope.organizationId,
      employeeUserId: scope.employeeId,
      memberId: target.id,
      month,
      actorId,
      action: "SETTINGS_UPDATED",
      ...(previous
        ? { before: json({ version: previous.version, settings: previous.data }) }
        : {}),
      after: json({ version: expectedVersion + 1, settings: next }),
    },
  });
  return readCompensation(tx, context, month, now);
}
export async function recordCompensation(
  tx: Client,
  context: Scope,
  value: unknown,
  monthValue: unknown,
  actorId: string,
  now = new Date(),
) {
  if (
    !object(value) ||
    typeof value.sourceKey !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.sourceKey)
  )
    fail("Цалингийн урьдчилсан тооцоог шинэчлээд дахин бүртгэнэ үү.");
  const expectedSettings = version(value.settingsVersion),
    expectedRecord = version(value.recordVersion);
  const month = monthBounds(monthValue).month,
    { scope, target } = context;
  await lockPayrollMonth(tx, scope.organizationId, month);
  const current = await calculate(tx, context, month, now),
    p = current.preview;
  if (current.manualConflicts.length)
    fail(current.manualConflicts.join(" "), 409);
  if (
    current.settingsVersion !== expectedSettings ||
    p.sourceKey !== value.sourceKey
  )
    fail(
      "Цалин, ирц эсвэл тохиргоо өөрчлөгдсөн байна. Тооцоог дахин ачаална уу.",
      409,
    );
  if (
    !p.complete ||
    p.earnedSalary === null ||
    p.insuranceBase === null ||
    p.ratePercent === null ||
    p.employerInsurance === null ||
    p.totalCost === null
  )
    fail(p.missingReasons.join(" ") || "Цалингийн тооцоо дутуу байна.", 409);
  const key = {
    organizationId: scope.organizationId,
    employeeUserId: scope.employeeId,
    month,
  };
  const previous = await tx.employeePayrollRecord.findUnique({
    where: { organizationId_employeeUserId_month: key },
  });
  if ((previous?.version ?? 0) !== expectedRecord)
    fail("Энэ сарын цалингийн бүртгэл өөрчлөгдсөн байна.", 409);
  const snapshot = {
    memberId: target.id,
    employeeName: displayName(target) || target.user.email || "Ажилтан",
    salary: p.earnedSalary,
    contractBonus: p.contractBonus,
    additionalBonus: p.additionalBonus,
    insuranceBase: p.insuranceBase,
    ratePercent: p.ratePercent,
    employerInsurance: p.employerInsurance,
    totalCost: p.totalCost,
    sourceKey: p.sourceKey,
    sourceSnapshot: json(current.basis),
    updatedById: actorId,
  };
  if (previous) {
    const changed = await tx.employeePayrollRecord.updateMany({
      where: { ...key, version: expectedRecord },
      data: { ...snapshot, version: { increment: 1 } },
    });
    if (!changed.count) fail("Цалингийн бүртгэл зэрэг өөрчлөгдсөн байна.", 409);
  } else
    await tx.employeePayrollRecord.create({
      data: { ...key, ...snapshot, createdById: actorId },
    });
  await tx.privatePayrollAudit.create({
    data: {
      ...key,
      memberId: target.id,
      actorId,
      action: previous ? "PAYROLL_REPLACED" : "PAYROLL_RECORDED",
      ...(previous
        ? {
            before: json({
              ...serializeRecord(previous),
              basis: previous.sourceSnapshot,
            }),
          }
        : {}),
      after: json({ version: expectedRecord + 1, ...p, basis: current.basis }),
    },
  });
  return readCompensation(tx, context, month, now);
}
