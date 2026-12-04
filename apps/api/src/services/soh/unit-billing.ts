import { Prisma, prisma } from "@mgl/database";
import { monthlyTariff, object, SohError } from "./policy";
import { serviceItemsByTariff } from "./service-templates";

export function householdIds(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > 1000 ||
      !value.every((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64))
    throw new SohError(400, "1–1000 тоот сонгоно уу.");
  return [...new Set(value)].sort();
}

export async function lockUnits(tx: Prisma.TransactionClient, associationId: string, ids?: string[]) {
  return tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "SohHousehold"
    WHERE "associationId" = ${associationId}
      ${ids ? Prisma.sql`AND id IN (${Prisma.join(ids)})` : Prisma.empty}
    ORDER BY id FOR UPDATE
  `;
}

export async function bulkUpdateUnits(associationId: string, value: unknown, associationFee: Prisma.Decimal | null) {
  const body = object(value);
  const ids = householdIds(body.ids);
  const set = object(body.set);
  const { archived, isActive } = set;
  if (associationFee !== null && set.monthlyFee !== undefined)
    throw new SohError(400, "Сарын нэгдсэн тарифыг СӨХ-ийн тохиргооноос өөрчилнө үү.");
  const monthlyFee = set.monthlyFee === undefined ? undefined : monthlyTariff(set.monthlyFee);
  if ((archived !== undefined && typeof archived !== "boolean") ||
      (isActive !== undefined && typeof isActive !== "boolean") ||
      (monthlyFee === undefined && archived === undefined && isActive === undefined))
    throw new SohError(400, "Өөрчлөх төлбөр, нэхэмжлэх төлөв эсвэл архивыг сонгоно уу.");

  const timestamp = new Date();
  return prisma.$transaction(async (tx) => {
    await lockUnits(tx, associationId, ids);
    const units = await tx.sohHousehold.findMany({
      where: { associationId, id: { in: ids } },
      select: { id: true, monthlyFee: true, archivedAt: true },
    });
    const byId = new Map(units.map((unit) => [unit.id, unit]));
    const skipped: { id: string; reason: "not_found" | "no_fee" }[] = [];
    const applicable: string[] = [];
    for (const id of ids) {
      const unit = byId.get(id);
      if (!unit) skipped.push({ id, reason: "not_found" });
      else if (isActive === true && Number(associationFee ?? monthlyFee ?? unit.monthlyFee) <= 0)
        skipped.push({ id, reason: "no_fee" });
      else applicable.push(id);
    }

    const data = {
      monthlyFee,
      isActive: monthlyFee === "0" ? false : isActive,
      ...(archived === true && { inviteHash: null, inviteExpiresAt: null }),
      ...(archived === false && { archivedAt: null }),
    };
    const { count } = await tx.sohHousehold.updateMany({
      where: { associationId, id: { in: applicable } },
      data,
    });
    if (archived === true) {
      await tx.sohHousehold.updateMany({
        where: { associationId, id: { in: applicable }, archivedAt: null },
        data: { archivedAt: timestamp },
      });
    }
    return { updated: count, skipped };
  }, { timeout: 15000 });
}

async function monthlyCandidates(
  db: Prisma.TransactionClient,
  associationId: string,
  period: string,
  associationFee: Prisma.Decimal | null,
) {
  const units = await db.sohHousehold.findMany({
    where: { associationId },
    select: {
      id: true,
      monthlyFee: true,
      isActive: true,
      archivedAt: true,
      charges: { where: { period, kind: "monthly" }, select: { id: true }, take: 1 },
    },
  });
  const included: { id: string; monthlyFee: Prisma.Decimal }[] = [];
  const excluded: {
    householdId: string;
    reason: "inactive" | "archived" | "no_fee" | "already_billed";
  }[] = [];
  for (const unit of units) {
    const monthlyFee = associationFee ?? unit.monthlyFee;
    if (unit.archivedAt) excluded.push({ householdId: unit.id, reason: "archived" });
    else if (monthlyFee.lessThanOrEqualTo(0)) excluded.push({ householdId: unit.id, reason: "no_fee" });
    else if (!unit.isActive) excluded.push({ householdId: unit.id, reason: "inactive" });
    else if (unit.charges.length) excluded.push({ householdId: unit.id, reason: "already_billed" });
    else included.push({ id: unit.id, monthlyFee });
  }
  return { included, excluded };
}

export async function monthlyPreview(associationId: string, period: string, associationFee: Prisma.Decimal | null) {
  const { included, excluded } = await monthlyCandidates(prisma, associationId, period, associationFee);
  const total = included.reduce((sum, unit) => sum.plus(unit.monthlyFee), new Prisma.Decimal(0));
  return { count: included.length, total: total.toFixed(2), excluded };
}

export async function createMonthlyCharges(associationId: string, period: string, dates: {
  dueAt: Date;
  remindAt: Date;
}) {
  return prisma.$transaction(async (tx) => {
    await lockUnits(tx, associationId);
    const association = await tx.sohAssociation.findUniqueOrThrow({
      where: { id: associationId },
      select: { defaultMonthlyFee: true, serviceTemplates: true },
    });
    const { included } = await monthlyCandidates(tx, associationId, period, association.defaultMonthlyFee);
    if (!included.length) return 0;
    const itemsByTariff = serviceItemsByTariff(association.serviceTemplates);
    const result = await tx.sohCharge.createMany({
      data: included.map(({ id, monthlyFee }) => ({
        householdId: id,
        period,
        amount: monthlyFee,
        ...dates,
        serviceItems: itemsByTariff.get(monthlyFee.toFixed(2)) ?? [],
      })),
      skipDuplicates: true,
    });
    return result.count;
  }, { timeout: 15000 });
}
