import type { Prisma } from "@mgl/database";
import { dayMs, dateKey, monthBounds } from "./calendar";
import { object, parseMonthlyContractBonus } from "./terms";

export type ContractBonusDefinition = {
  contractId: string;
  amountMnt: string;
  condition: string;
  startsOn: string;
  endsOn: string | null;
  applicableFrom: string;
  applicableTo: string;
};
type BonusContract = {
  id: string;
  startsOn: Date;
  endsOn: Date | null;
  employeeSignedAt: Date | null;
  terms: Prisma.JsonValue;
};
export type ContractBonusQuery = {
  organizationId: string;
  employeeId: string;
  month: string;
  /** Civil date in the organization's payroll timezone. */
  asOf: string;
  employmentEndedAt?: Date | null;
};

/** Resolve the effective accepted contract before checking expiry: no revival of an older rate. */
export function applicableContractBonuses(
  contracts: readonly BonusContract[],
  query: Pick<ContractBonusQuery, "month" | "asOf" | "employmentEndedAt">,
): ContractBonusDefinition[] {
  const { first, last } = monthBounds(query.month);
  const asOf = new Date(`${query.asOf}T00:00:00Z`);
  const high = Math.min(+last, +asOf, +(query.employmentEndedAt ?? last));
  const ordered = [...contracts].sort(
    (left, right) =>
      +right.startsOn - +left.startsOn ||
      +(right.employeeSignedAt ?? new Date(0)) - +(left.employeeSignedAt ?? new Date(0)) ||
      right.id.localeCompare(left.id),
  );
  const definitions = new Map<string, ContractBonusDefinition>();
  for (let day = +first; day <= high; day += dayMs) {
    const current = ordered.find((contract) => +contract.startsOn <= day);
    if (!current || (current.endsOn && +current.endsOn < day)) continue;
    const bonus = parseMonthlyContractBonus(object(current.terms).monthlyBonus);
    if (bonus.amountMnt === "0.00") continue;
    const applicable = dateKey(new Date(day));
    const existing = definitions.get(current.id);
    if (existing) {
      existing.applicableTo = applicable;
    } else {
      definitions.set(current.id, {
        contractId: current.id,
        amountMnt: bonus.amountMnt,
        condition: bonus.condition,
        startsOn: dateKey(current.startsOn),
        endsOn: current.endsOn ? dateKey(current.endsOn) : null,
        applicableFrom: applicable,
        applicableTo: applicable,
      });
    }
  }
  return [...definitions.values()];
}

export async function readContractBonusDefinitions(
  tx: Prisma.TransactionClient,
  query: ContractBonusQuery,
): Promise<ContractBonusDefinition[]> {
  const { last } = monthBounds(query.month);
  const rows = await tx.employmentContract.findMany({
    where: {
      organizationId: query.organizationId,
      employeeUserId: query.employeeId,
      state: "ACCEPTED",
      startsOn: { lte: last },
    },
    select: {
      id: true,
      startsOn: true,
      endsOn: true,
      employeeSignedAt: true,
      terms: true,
    },
  });
  return applicableContractBonuses(rows, query);
}
