import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@mgl/database";
import { findStoreCatalogSortPage, type StoreSortCandidate } from "./store-catalog-sort.service";

function product(index: number): StoreSortCandidate {
  return {
    id: `product-${String(index).padStart(3, "0")}`,
    name: `Product ${String(index).padStart(3, "0")}`,
    price: new Prisma.Decimal(100 + index),
    stock: index,
    unit: "pcs",
    discounts: [],
  };
}

test("discounted price is globally ordered before two pages are selected", async () => {
  const rows = Array.from({ length: 60 }, (_, index) => product(index));
  rows[59].discounts = [{ percent: 90 }];
  const load = async () => [...rows];
  const first = await findStoreCatalogSortPage({ where: {}, sort: "priceAsc", offset: 0, limit: 30 }, load);
  const second = await findStoreCatalogSortPage({ where: {}, sort: "priceAsc", offset: 30, limit: 30 }, load);
  assert.equal(first.ids[0], "product-059", "cheapest must be on page one even when originally last");
  assert.equal(first.total, 60);
  assert.equal(new Set([...first.ids, ...second.ids]).size, 60);
  assert.equal(first.ids.at(-1), "product-028");
  assert.equal(second.ids[0], "product-029");
});

test("stock quantities normalize kilogram storage and ties have a stable ID order", async () => {
  const rows = [product(2), product(1), product(0)];
  rows[0].stock = 1_000;
  rows[0].unit = "kg";
  rows[1].stock = 5;
  rows[2].stock = 5;
  const page = await findStoreCatalogSortPage({ where: {}, sort: "stockDesc", offset: 0, limit: 30 }, async () => rows);
  assert.deepEqual(page.ids, ["product-000", "product-001", "product-002"]);
});
