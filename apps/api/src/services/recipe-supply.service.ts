import type { Prisma } from "@mgl/database";
import {
  parseSupplyMonth,
  summarizeSupplyMonth,
  type RecipeSupplyChoice,
  type SupplyMonth,
} from "@mgl/types";

function materialPrices(
  data: SupplyMonth,
  sourceMonth: string,
  selectedMonth: string,
): RecipeSupplyChoice[] {
  return summarizeSupplyMonth(data).map((row) => {
    // An unvalued opening stock can prevent stock valuation even when the
    // purchase prices on this month's receipts are known.
    const unitPrice =
      row.unitCost ??
      (row.receivedQuantity > 0
        ? Math.round((row.purchaseCost / row.receivedQuantity) * 1_000_000) /
          1_000_000
        : null);
    return {
      id: row.id,
      name: row.name,
      unit: row.unit,
      unitPrice,
      ...(unitPrice !== null &&
      (sourceMonth !== selectedMonth || row.unitCost === null)
        ? { priceFromMonth: sourceMonth }
        : {}),
    };
  });
}

/** Quote a recipe as of a month without opening or modifying stock periods. */
export async function readRecipeSupply(
  db: Pick<Prisma.TransactionClient, "restaurantSupplyMonth">,
  organizationId: string,
  month: string,
): Promise<RecipeSupplyChoice[]> {
  const source = await db.restaurantSupplyMonth.findFirst({
    where: { organizationId, month: { lte: month } },
    orderBy: { month: "desc" },
    select: { month: true, data: true },
  });
  if (!source) return [];
  const parsed = parseSupplyMonth(source.month, source.data);
  if (!parsed.ok) throw new Error("Invalid supply month data");
  const choices = materialPrices(parsed.value, source.month, month);
  const missing = new Map(
    choices
      .filter((item) => item.unitPrice === null)
      .map((item) => [item.id, item]),
  );
  let before = source.month;
  const pageSize = 6;
  while (missing.size) {
    const history = await db.restaurantSupplyMonth.findMany({
      where: { organizationId, month: { lt: before } },
      orderBy: { month: "desc" },
      select: { month: true, data: true },
      take: pageSize,
    });
    for (const past of history) {
      const previous = parseSupplyMonth(past.month, past.data);
      if (!previous.ok) return choices;
      const previousPrices = new Map(
        materialPrices(previous.value, past.month, month).map((item) => [
          item.id,
          item,
        ]),
      );
      for (const [id, choice] of missing) {
        const price = previousPrices.get(id);
        // A deletion or change of identity breaks that material's price history.
        if (
          !price ||
          price.name !== choice.name ||
          price.unit !== choice.unit
        ) {
          missing.delete(id);
        } else if (price.unitPrice !== null) {
          choice.unitPrice = price.unitPrice;
          choice.priceFromMonth = past.month;
          missing.delete(id);
        }
      }
      if (!missing.size) return choices;
      before = past.month;
    }
    if (history.length < pageSize) break;
  }
  return choices;
}
