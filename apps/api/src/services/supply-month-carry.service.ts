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
      openingQuantity: Math.max(0, balance?.remainingQuantity ?? 0),
      openingUnitPrice:
        balance?.unitCost == null || balance.remainingQuantity < 0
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
  if (!parsed.ok) return { materials: [] };

  const { materials, posBindings } = parsed.value;
  const opening: SupplyMonth = {
    materials: openingMaterials(materials),
    ...(posBindings ? { posBindings } : {}),
  };
  try {
    const pos = await readSupplyPosSources(tx, organizationId, previous.month);
    const analysis = analyzePosRecipeConsumption(
      materials,
      posBindings ?? [],
      pos.posSources,
    );
    // An incomplete month starts the next period at zero with editable openings.
    if (analysis.issues.length || pos.uncapturedSaleLines) return opening;
    const summary = summarizeSupplyMonth(parsed.value, analysis.consumptions);
    opening.materials = openingMaterials(materials, summary);
  } catch (error) {
    if (!(error instanceof SupplyPosDataError)) throw error;
  }
  return opening;
}

/** Caller holds the Organization row lock, shared with monthly saves and POS sales.
 * Set the opening once. Later corrections to an earlier period cannot overwrite it. */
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
  if (current || month > businessMonth(now)) return current;
  let previous = await tx.restaurantSupplyMonth.findFirst({
    where: { organizationId, month: { lt: month } },
    orderBy: { month: "desc" },
    select,
  });
  if (!previous) return null;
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
