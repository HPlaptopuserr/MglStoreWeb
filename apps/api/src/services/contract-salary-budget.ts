import { Prisma } from "@mgl/database";

type BudgetMember = { userId: string; employmentEndedAt: Date | null };
type BudgetContract = {
  id: string;
  employeeUserId: string;
  employeeName: string;
  startsOn: Date;
  endsOn: Date | null;
  employeeSignedAt: Date | null;
  monthlySalary: Prisma.Decimal;
};

/** Calendar-day contractual estimate; never earned, paid or posted payroll. */
export function calculateContractSalaryBudget(
  year: number,
  members: BudgetMember[],
  contracts: BudgetContract[],
) {
  const monthTotals = Array.from({ length: 12 }, () => new Prisma.Decimal(0));
  const byEmployee = new Map<string, BudgetContract[]>();
  for (const contract of contracts) {
    const rates = byEmployee.get(contract.employeeUserId) ?? [];
    rates.push(contract);
    byEmployee.set(contract.employeeUserId, rates);
  }
  const employees: Array<{
    userId: string;
    name: string;
    annualBaseSalary: string;
  }> = [];
  for (const member of members) {
    const rates = [...(byEmployee.get(member.userId) ?? [])].sort(
      (left, right) =>
        +right.startsOn - +left.startsOn ||
        (right.employeeSignedAt?.getTime() ?? Number.NEGATIVE_INFINITY) -
          (left.employeeSignedAt?.getTime() ?? Number.NEGATIVE_INFINITY) ||
        right.id.localeCompare(left.id),
    );
    let annual = new Prisma.Decimal(0);
    let name: string | null = null;
    for (let month = 0; month < 12; month++) {
      const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const coveredDays = new Map<BudgetContract, number>();
      for (let day = 1; day <= daysInMonth; day++) {
        const date = Date.UTC(year, month, day);
        if (member.employmentEndedAt && date > +member.employmentEndedAt)
          continue;
        // Resolve the replacement first. Its expiry must not revive an older
        // overlapping agreement that would otherwise still cover the day.
        const rate = rates.find((candidate) => +candidate.startsOn <= date);
        if (!rate || (rate.endsOn && +rate.endsOn < date)) continue;
        coveredDays.set(rate, (coveredDays.get(rate) ?? 0) + 1);
        name = rate.employeeName.trim() || "Ажилтан";
      }
      const amount = [...coveredDays]
        .reduce(
          (sum, [rate, days]) =>
            sum.plus(rate.monthlySalary.mul(days).div(daysInMonth)),
          new Prisma.Decimal(0),
        )
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      monthTotals[month] = monthTotals[month].plus(amount);
      annual = annual.plus(amount);
    }
    // A valid zero-salary contract still counts as contract coverage.
    if (name !== null)
      employees.push({
        userId: member.userId,
        name,
        annualBaseSalary: annual.toFixed(2),
      });
  }
  employees.sort(
    (left, right) =>
      left.name.localeCompare(right.name) ||
      left.userId.localeCompare(right.userId),
  );
  return {
    year,
    basis: "CALENDAR_DAYS" as const,
    basisScope: "CURRENT_ROSTER" as const,
    annualBaseSalary: monthTotals
      .reduce((sum, amount) => sum.plus(amount), new Prisma.Decimal(0))
      .toFixed(2),
    employeeCount: employees.length,
    months: monthTotals.map((amount, month) => ({
      month: `${year}-${String(month + 1).padStart(2, "0")}`,
      baseSalary: amount.toFixed(2),
    })),
    employees,
  };
}

export async function readContractSalaryBudget(
  tx: Prisma.TransactionClient,
  organizationId: string,
  year: number,
) {
  const members = await tx.organizationMember.findMany({
    where: {
      organizationId,
      isActive: true,
      deletedAt: null,
      user: { isActive: true, deletedAt: null },
      organization: { status: "ACTIVE", deletedAt: null },
    },
    select: { userId: true, employmentEndedAt: true },
  });
  const contracts = members.length
    ? await tx.employmentContract.findMany({
        where: {
          organizationId,
          employeeUserId: { in: members.map((member) => member.userId) },
          state: "ACCEPTED",
          startsOn: { lte: new Date(Date.UTC(year, 11, 31)) },
        },
        select: {
          id: true,
          employeeUserId: true,
          employeeName: true,
          startsOn: true,
          endsOn: true,
          employeeSignedAt: true,
          monthlySalary: true,
        },
      })
    : [];
  return calculateContractSalaryBudget(year, members, contracts);
}
