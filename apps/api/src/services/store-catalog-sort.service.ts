import { prisma, type Prisma } from "@mgl/database";
import { fromPosStoredStockQuantity } from "@mgl/types";

export type StoreCatalogSort = "nameAsc" | "priceAsc" | "priceDesc" | "stockDesc";

export function parseStoreCatalogSort(value: unknown): StoreCatalogSort | null {
  return value === "nameAsc" || value === "priceAsc" ||
    value === "priceDesc" || value === "stockDesc"
    ? value
    : null;
}

function sortSelect(now: Date) {
  return {
    id: true,
    name: true,
    price: true,
    stock: true,
    unit: true,
    discounts: {
      where: { isActive: true, validUntil: { gte: now } },
      select: { percent: true },
      orderBy: { id: "asc" as const },
      take: 1,
    },
  } satisfies Prisma.ProductSelect;
}

export type StoreSortCandidate = Prisma.ProductGetPayload<{
  select: ReturnType<typeof sortSelect>;
}>;

interface StoreCatalogSortInput {
  where: Prisma.ProductWhereInput;
  sort: StoreCatalogSort;
  offset: number;
  limit: number;
}

/** Select ranking fields globally, then hydrate only the requested page. */
export async function findStoreCatalogSortPage(
  input: StoreCatalogSortInput,
  load: (where: Prisma.ProductWhereInput) => Promise<StoreSortCandidate[]> =
    (where) => prisma.product.findMany({ where, select: sortSelect(new Date()) }),
) {
  const price = (row: StoreSortCandidate) => {
    const discount = Number(row.discounts[0]?.percent ?? 0);
    return Number(row.price) * (discount > 0 ? 1 - discount / 100 : 1);
  };
  const rows = await load(input.where);
  rows.sort((a, b) => {
    let difference: number;
    switch (input.sort) {
      case "nameAsc":
        difference = a.name.localeCompare(b.name);
        break;
      case "priceAsc":
        difference = price(a) - price(b);
        break;
      case "priceDesc":
        difference = price(b) - price(a);
        break;
      case "stockDesc":
        difference = fromPosStoredStockQuantity(b.stock, b.unit) -
          fromPosStoredStockQuantity(a.stock, a.unit);
        break;
    }
    return difference || a.id.localeCompare(b.id);
  });
  return {
    ids: rows
      .slice(input.offset, input.limit > 0 ? input.offset + input.limit : undefined)
      .map((row) => row.id),
    total: rows.length,
  };
}
