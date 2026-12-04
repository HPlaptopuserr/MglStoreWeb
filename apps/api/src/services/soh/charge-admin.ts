import { createHash } from "node:crypto";
import { Prisma, prisma } from "@mgl/database";
import { billingPeriod, dueDate, money, object, SohError, text } from "./policy";
import { householdIds, lockUnits } from "./unit-billing";

const historicalChargeTitle = "Өмнөх сарын өр";

export async function createHistoricalCharges(associationId: string, value: unknown, currentPeriod: string) {
  const body = object(value);
  const period = billingPeriod(body.period);
  if (period >= currentPeriod)
    throw new SohError(400, "Өмнөх сар сонгоно уу.");
  const dueAt = dueDate(body.dueDate, period);
  const entries: unknown[] = Array.isArray(body.entries) ? body.entries : [];
  const rows = entries.map((value) => {
    const row = object(value);
    return {
      householdId: text(row, "householdId", 64),
      amount: new Prisma.Decimal(money(row.amount)),
    };
  });
  const ids = householdIds(rows.map((row) => row.householdId));
  if (ids.length !== rows.length)
    throw new SohError(400, "Нэг тоотыг нэг удаа сонгоно уу.");
  const amounts = new Map(rows.map(({ householdId, amount }) => [householdId, amount]));

  return prisma.$transaction(async (tx) => {
    await lockUnits(tx, associationId, ids);
    const units = await tx.sohHousehold.findMany({
      where: { id: { in: ids }, associationId, archivedAt: null },
      select: {
        id: true,
        building: true,
        entrance: true,
        unitNumber: true,
        charges: {
          where: { period, kind: "monthly" },
          select: { amount: true, dueAt: true, title: true, voidedAt: true },
          take: 1,
        },
      },
    });
    if (units.length !== ids.length)
      throw new SohError(409, "Сонгосон тоот олдохгүй эсвэл архивлагдсан байна.");

    const pending = units.filter((unit) => {
      const existing = unit.charges[0];
      if (!existing) return true;
      if (existing.title === historicalChargeTitle && !existing.voidedAt &&
          existing.amount.eq(amounts.get(unit.id)!) && existing.dueAt.getTime() === dueAt.getTime())
        return false;
      const label = [unit.building, unit.entrance, unit.unitNumber].filter(Boolean).join(" / ");
      throw new SohError(409, `${label} тоотод ${period} сарын нэхэмжлэл бүртгэлтэй байна.`);
    });
    if (pending.length) {
      await tx.sohCharge.createMany({
        data: pending.map(({ id }) => {
          const amount = amounts.get(id)!;
          return {
            householdId: id,
            period,
            kind: "monthly",
            title: historicalChargeTitle,
            amount,
            dueAt,
            remindAt: dueAt,
            reminderStatus: "SKIPPED",
            serviceItems: [{ name: historicalChargeTitle, amount: amount.toFixed(2) }],
          };
        }),
      });
    }
    return { created: pending.length, alreadyRecorded: units.length - pending.length };
  }, { timeout: 15000 });
}

export async function createOneOffCharges(associationId: string, value: unknown, requestKey?: string) {
  const body = object(value);
  const ids = householdIds(body.householdIds);
  const title = text(body, "title", 120);
  const amount = new Prisma.Decimal(money(body.amount));
  const date = text(body, "dueDate", 10);
  const period = billingPeriod(date.slice(0, 7));
  const dueAt = dueDate(date, period);
  const remindAt = new Date(`${date}T01:00:00.000Z`);
  if (requestKey && !/^[a-z0-9_-]{1,100}$/i.test(requestKey))
    throw new SohError(400, "Нэхэмжлэлийн хүсэлтийн дугаар буруу байна.");
  const payloadHash = createHash("sha256").update(JSON.stringify([ids, title, amount.toFixed(2), date])).digest("hex");
  const oneOffRequestId = requestKey ?? payloadHash;

  return prisma.$transaction(async (tx) => {
    // Serialize retries for the same association/request key, including requests with disjoint unit sets.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${associationId + ":" + oneOffRequestId}, 0))`;
    const existing = await tx.sohCharge.findMany({
      where: { oneOffRequestId, household: { associationId } },
      select: { id: true, householdId: true, title: true, amount: true, dueAt: true },
    });
    if (existing.length) {
      const selected = new Set(ids);
      if (existing.length !== ids.length || existing.some((charge) =>
        !selected.has(charge.householdId) || charge.title !== title ||
        !charge.amount.equals(amount) || charge.dueAt.getTime() !== dueAt.getTime()))
        throw new SohError(409, "Энэ хүсэлтийн дугаараар өөр нэхэмжлэл бүртгэгдсэн байна.");
      return { created: 0, ids: existing.map(({ id }) => id) };
    }

    await lockUnits(tx, associationId, ids);
    const count = await tx.sohHousehold.count({
      where: { id: { in: ids }, associationId, archivedAt: null },
    });
    if (count !== ids.length)
      throw new SohError(409, "Сонгосон тоот олдохгүй эсвэл архивлагдсан байна.");

    const charges = await tx.sohCharge.createManyAndReturn({
      data: ids.map((householdId) => ({
        householdId, period, title, amount, dueAt, remindAt, oneOffRequestId, kind: "one_off",
      })),
      select: { id: true },
    });
    return { created: charges.length, ids: charges.map(({ id }) => id) };
  }, { timeout: 15000 });
}

type AdminChargeAction =
  | { action: "void"; reason: string }
  | { action: "manual-payment"; method: "cash" | "transfer"; paidAt: Date; note: string };

export function parseManualPayment(value: unknown): AdminChargeAction {
  const body = object(value);
  const { method } = body;
  if (method !== "cash" && method !== "transfer")
    throw new SohError(400, "Бэлэн эсвэл дансаар төлсөн эсэхийг сонгоно уу.");
  const date = text(body, "paidAt", 30);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const paidAt = new Date(dateOnly ? `${date}T00:00:00+08:00` : date);
  const validDateOnly = !dateOnly || (Number.isFinite(paidAt.getTime()) &&
    new Date(paidAt.getTime() + 8 * 3600_000).toISOString().slice(0, 10) === date);
  if (!validDateOnly || (!dateOnly && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(date)) ||
      !Number.isFinite(paidAt.getTime()) || paidAt > new Date())
    throw new SohError(400, "Төлсөн огноо буруу эсвэл ирээдүйн огноо байна.");
  return { action: "manual-payment", method, paidAt, note: text(body, "note", 500) };
}

export async function recordAdminChargeAction(associationId: string, chargeId: string, userId: string, change: AdminChargeAction) {
  return prisma.$transaction(async (tx) => {
    const scope = { id: chargeId, household: { associationId } };
    const unit = await tx.sohCharge.findFirst({ where: scope, select: { householdId: true } });
    if (!unit) throw new SohError(404, "Нэхэмжлэл олдсонгүй.");
    await lockUnits(tx, associationId, [unit.householdId]);
    const charge = await tx.sohCharge.findFirstOrThrow({
      where: scope,
      select: {
        paidAt: true, voidedAt: true, voidReason: true,
        manualPaymentMethod: true, manualPaymentNote: true,
        paymentLinks: { where: { releasedAt: null }, select: { paymentId: true }, take: 1 },
      },
    });
    if (change.action === "void" && charge.voidedAt && change.reason === charge.voidReason)
      return { voided: true };
    if (change.action === "manual-payment" && charge.paidAt?.getTime() === change.paidAt.getTime() &&
        charge.manualPaymentMethod === change.method && charge.manualPaymentNote === change.note)
      return { paid: true };
    if (charge.paidAt || charge.voidedAt)
      throw new SohError(409, "Энэ нэхэмжлэл төлөгдсөн эсвэл хүчингүй болсон байна.");
    if (charge.paymentLinks.length)
      throw new SohError(409, "Энэ нэхэмжлэл Minu QR-тай байна. Эхлээд QR-ийн төлөв шалгах эсвэл цуцална уу.");

    const now = new Date();
    await tx.sohCharge.update({
      where: { id: chargeId },
      data: {
        reminderStatus: "SKIPPED",
        reminderUpdatedAt: now,
        ...(change.action === "void"
          ? { voidedAt: now, voidedById: userId, voidReason: change.reason }
          : {
              paidAt: change.paidAt, manualRecordedAt: now, manualPaidById: userId,
              manualPaymentMethod: change.method, manualPaymentNote: change.note,
            }),
      },
    });
    return change.action === "void" ? { voided: true } : { paid: true };
  });
}
