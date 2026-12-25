import type { Prisma } from "@mgl/database";
import {
  analyzePosRecipeConsumption,
  parseSupplyMonth,
  summarizeSupplyMonth,
  type MaterialSupplySummary,
  type SupplyMaterial,
  type SupplyMonth,
} from "@mgl/types";
import { bindPendingRecipeSnapshots } from "./pos-recipe-snapshot.service";
import {
  readSupplyPosSources,
  SupplyPosDataError,
} from "./supply-pos-consumption.service";

export class SupplyCarryConflict extends Error {}

const select = {
  month: true,
  data: true,
  version: true,
  updatedAt: true,
} as const;
const nextMonth = (month: string) => {
  const [year, number] = month.split("-").map(Number);
  return number === 12
    ? `${year + 1}-01`
    : `${year}-${String(number + 1).padStart(2, "0")}`;
};
const businessMonth = (now: Date) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ulaanbaatar",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}`;
};

type StoredMonth = {
  month: string;
  data: Prisma.JsonValue;
  version: number;
  updatedAt: Date;
};

export function supplyMonthJson(data: SupplyMonth): Prisma.InputJsonObject {
  return {
    materials: data.materials.map((item) => ({
      ...item,
      ...(item.adjustments
        ? { adjustments: item.adjustments.map((row) => ({ ...row })) }
        : {}),
      receipts: item.receipts.map((row) => ({ ...row })),
      usages: item.usages.map((row) => ({ ...row })),
    })),
    ...(data.posBindings
      ? { posBindings: data.posBindings.map((binding) => ({ ...binding })) }
      : {}),
    ...(data.pendingCarry ? { pendingCarry: { ...data.pendingCarry } } : {}),
  };
}

function openingMaterials(
  materials: SupplyMaterial[],
  balances: MaterialSupplySummary[] = [],
): SupplyMaterial[] {
  const byId = new Map(balances.map((balance) => [balance.id, balance]));
  return materials.map(({ id, name, unit, category }) => {
    const balance = byId.get(id);
    return {
      id,
      name,
      unit,
      ...(category === undefined ? {} : { category }),
      openingQuantity: balance?.remainingQuantity ?? 0,
      openingUnitPrice:
        balance?.unitCost == null
          ? null
          : Math.round(balance.unitCost * 100) / 100,
      receipts: [],
      usages: [],
    };
  });
}

async function carryData(
  tx: Prisma.TransactionClient,
  organizationId: string,
  previous: StoredMonth,
): Promise<SupplyMonth> {
  const parsed = parseSupplyMonth(previous.month, previous.data);
  let message = `${previous.month} сарын материалын бүртгэл буруу байна.`;
  try {
    if (parsed.ok) {
      message = parsed.value.pendingCarry?.message ?? "";
      if (!message) {
        const pos = await readSupplyPosSources(
          tx,
          organizationId,
          previous.month,
        );
        const analysis = analyzePosRecipeConsumption(
          parsed.value.materials,
          parsed.value.posBindings ?? [],
          pos.posSources,
        );
        if (analysis.issues.length || pos.uncapturedSaleLines) {
          message = `${previous.month} сарын жорын зарцуулалтын тооцоо дутуу байна. Өмнөх сарын орцын холбоосыг шалгана уу.`;
        } else {
          const summary = summarizeSupplyMonth(
            parsed.value,
            analysis.consumptions,
          );
          if (summary.some((item) => item.remainingQuantity < 0)) {
            message = `${previous.month} сарын сөрөг үлдэгдлийг засна уу.`;
          } else {
            return {
              materials: openingMaterials(parsed.value.materials, summary),
              ...(parsed.value.posBindings
                ? { posBindings: parsed.value.posBindings }
                : {}),
            };
          }
        }
      }
    }
  } catch (error) {
    if (!(error instanceof SupplyPosDataError)) throw error;
    message = `${previous.month} сарын борлуулалтын жорын мэдээлэл буруу байна.`;
  }
  // Keep material identities available for new receipts and recipe snapshots.
  // Zero is provisional here; pendingCarry prevents it becoming a final opening.
  return {
    materials: parsed.ok ? openingMaterials(parsed.value.materials) : [],
    ...(parsed.ok && parsed.value.posBindings
      ? { posBindings: parsed.value.posBindings }
      : {}),
    pendingCarry: { fromMonth: previous.month, message },
  };
}

/** Caller holds the Organization row lock, shared with monthly saves and POS sales.
 * Pending openings can be finalized later without replacing receipts or usages.
 * Existing finalized months, including manual openings, are never overwritten. */
export async function ensureSupplyMonth(
  tx: Prisma.TransactionClient,
  organizationId: string,
  month: string,
  now = new Date(),
): Promise<StoredMonth | null> {
  const current = await tx.restaurantSupplyMonth.findUnique({
    where: { organizationId_month: { organizationId, month } },
    select,
  });
  if (month > businessMonth(now)) return current;
  if (current) {
    const parsed = parseSupplyMonth(month, current.data);
    if (!parsed.ok || !parsed.value.pendingCarry) return current;
    const previous = await ensureSupplyMonth(
      tx,
      organizationId,
      parsed.value.pendingCarry.fromMonth,
      now,
    );
    if (!previous) return current;
    const carried = await carryData(tx, organizationId, previous);
    if (carried.pendingCarry) return current;
    const existing = new Map(
      parsed.value.materials.map((item) => [item.id, item]),
    );
    const merged: SupplyMonth = {
      materials: carried.materials.map((opening) => {
        const item = existing.get(opening.id);
        return item
          ? {
              ...opening,
              ...item,
              openingQuantity: opening.openingQuantity,
              openingUnitPrice: opening.openingUnitPrice,
            }
          : opening;
      }),
      posBindings: parsed.value.posBindings ?? carried.posBindings,
    };
    const carriedIds = new Set(carried.materials.map((item) => item.id));
    merged.materials.push(
      ...parsed.value.materials.filter((item) => !carriedIds.has(item.id)),
    );
    // Never attach an opening to a different material identity or drop new entries.
    if (
      carried.materials.some((item) => {
        const stored = existing.get(item.id);
        return (
          stored && (stored.name !== item.name || stored.unit !== item.unit)
        );
      }) ||
      !parseSupplyMonth(month, merged).ok
    )
      return current;
    const json = supplyMonthJson(merged);
    const stored = await tx.restaurantSupplyMonth.upsert({
      where: { organizationId_month: { organizationId, month } },
      create: { organizationId, month, data: json },
      update: { data: json, version: { increment: 1 } },
      select,
    });
    await bindPendingRecipeSnapshots(tx, organizationId, month, merged);
    return stored;
  }
  let previous = await tx.restaurantSupplyMonth.findFirst({
    where: { organizationId, month: { lt: month } },
    orderBy: { month: "desc" },
    select,
  });
  if (!previous) return null;
  previous =
    (await ensureSupplyMonth(tx, organizationId, previous.month, now)) ??
    previous;
  while (previous.month < month) {
    const next = nextMonth(previous.month);
    const data = await carryData(tx, organizationId, previous);
    const valid = parseSupplyMonth(next, data);
    if (!valid.ok) throw new SupplyCarryConflict(valid.message);
    previous = await tx.restaurantSupplyMonth.create({
      data: { organizationId, month: next, data: supplyMonthJson(valid.value) },
      select,
    });
    await bindPendingRecipeSnapshots(tx, organizationId, next, valid.value);
  }
  return previous;
}
