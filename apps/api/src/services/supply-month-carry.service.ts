import type { Prisma } from "@mgl/database";
import {
  analyzePosRecipeConsumption,
  parseSupplyMonth,
  summarizeSupplyMonth,
} from "@mgl/types";
import { bindPendingRecipeSnapshots } from "./pos-recipe-snapshot.service";
import { readSupplyPosSources } from "./supply-pos-consumption.service";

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

/** Caller holds the Organization row lock, shared with monthly saves and POS sales.
 * Initialize missing months once. Existing months, including manually saved openings,
 * are never overwritten. Future months wait until the business month begins. */
export async function ensureSupplyMonth(
  tx: Prisma.TransactionClient,
  organizationId: string,
  month: string,
  now = new Date(),
) {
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

  // Fill skipped months in order so sales during those months consume the carried stock.
  while (previous.month < month) {
    const parsed = parseSupplyMonth(previous.month, previous.data);
    if (!parsed.ok)
      throw new SupplyCarryConflict(
        `${previous.month} сарын материалын бүртгэл буруу байна.`,
      );
    const pos = await readSupplyPosSources(tx, organizationId, previous.month);
    const analysis = analyzePosRecipeConsumption(
      parsed.value.materials,
      parsed.value.posBindings ?? [],
      pos.posSources,
    );
    if (analysis.issues.length || pos.uncapturedSaleLines) {
      throw new SupplyCarryConflict(
        `${previous.month} сарын жорын зарцуулалтын тооцоо дутуу байна. Өмнөх сарын орцын холбоосыг шалгана уу.`,
      );
    }
    const summary = summarizeSupplyMonth(parsed.value, analysis.consumptions);
    if (summary.some((item) => item.remainingQuantity < 0)) {
      throw new SupplyCarryConflict(
        `${previous.month} сарын сөрөг үлдэгдлийг зассаны дараа дараагийн сарын эхний үлдэгдэл автоматаар шилжинэ.`,
      );
    }
    const next = nextMonth(previous.month);
    const data = {
      materials: summary.map((item) => ({
        id: item.id,
        name: item.name,
        unit: item.unit,
        openingQuantity: item.remainingQuantity,
        openingUnitPrice:
          item.unitCost === null ? null : Math.round(item.unitCost * 100) / 100,
        receipts: [],
        usages: [],
      })),
      ...(parsed.value.posBindings
        ? {
            posBindings: parsed.value.posBindings.map((binding) => ({
              ...binding,
            })),
          }
        : {}),
    };
    const valid = parseSupplyMonth(next, data);
    if (!valid.ok)
      throw new SupplyCarryConflict(
        `${previous.month} сарын үлдэгдлийг шилжүүлэх боломжгүй: ${valid.message}`,
      );
    previous = await tx.restaurantSupplyMonth.create({
      data: { organizationId, month: next, data },
      select,
    });
    await bindPendingRecipeSnapshots(tx, organizationId, next, valid.value);
  }
  return previous;
}
