import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma, type Prisma } from "@mgl/database";
import router from "./cafe-daily-stock.routes";
import { JWT_SECRET } from "./_shared";

let server: Server;
let base: string;
let organizationId = "store";
let writes = 0;
const restores: Array<() => void> = [];
function stub(target: object, key: string, value: unknown) {
  const previous: unknown = Reflect.get(target, key);
  Reflect.set(target, key, value);
  restores.push(() => {
    Reflect.set(target, key, previous);
  });
}
const headers = {
  Authorization: `Bearer ${jwt.sign({ userId: "owner", organizationId: "store" }, JWT_SECRET)}`,
  "Content-Type": "application/json",
};
const goods = [
  { id: "water", name: "Цэвэр ус", restaurantProductType: "RESALE" },
  { id: "cake", name: "Бялуу", restaurantProductType: "RESALE" },
  { id: "coffee", name: "Americano", restaurantProductType: "PREPARED" },
  { id: "bubble", name: "Bubble tea", restaurantProductType: "PREPARED" },
  { id: "room", name: "Өрөө", restaurantProductType: "SERVICE" },
  { id: "legacy", name: "Шинэ бараа", restaurantProductType: null },
];
before(async () => {
  const app = express();
  app.use(express.json(), router);
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/restaurant/pos/cafe-daily-stock`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
afterEach(() => {
  while (restores.length) restores.pop()?.();
});
beforeEach(() => {
  organizationId = "store";
  writes = 0;
  stub(prisma.user, "findUnique", async () => ({
    id: "owner",
    role: "USER",
    isActive: true,
    deletedAt: null,
  }));
  stub(prisma.organizationMember, "findFirst", async () => ({
    organizationId: "store",
    role: "OWNER",
    capabilities: [],
  }));
  stub(prisma.organization, "findUnique", async () => null);
  stub(prisma.branch, "findFirst", async () => ({
    id: "branch",
    name: "Arc",
    organizationId,
  }));
  stub(prisma.siteSetting, "findUnique", async () => ({ value: "CAFE" }));
  stub(
    prisma.product,
    "findMany",
    async (input: Prisma.ProductFindManyArgs) => {
      assert.equal(input.where?.organizationId, "store");
      assert.equal(input.where?.restaurantProductType, "RESALE");
      const idFilter = input.where?.id;
      const ids =
        idFilter && typeof idFilter === "object" && "in" in idFilter
          ? idFilter.in
          : undefined;
      return goods
        .filter(
          (item) =>
            item.restaurantProductType === "RESALE" &&
            (!Array.isArray(ids) || ids.includes(item.id)),
        )
        .map((item) => ({
          ...item,
          sku: null,
          unit: "pcs",
          isActive: true,
          menuCategory: null,
          images: [],
        }));
    },
  );
  stub(prisma.product, "count", async (input: Prisma.ProductCountArgs) => {
    assert.equal(input.where?.restaurantProductType, null);
    return 1;
  });
  stub(prisma.cafeDailyStock, "findMany", async () => []);
  stub(prisma.restaurantMenuCategory, "findMany", async () => []);
  stub(prisma.posSaleLine, "groupBy", async () => [
    { productId: "coffee", _sum: { qty: 5 } },
    { productId: "bubble", _sum: { qty: 3 } },
    { productId: "water", _sum: { qty: 2 } },
  ]);
  stub(prisma.cafeDailyStockReceipt, "groupBy", async () => [
    { productId: "water", _sum: { quantity: 10 } },
  ]);
  stub(
    prisma.cafeDailyStockReceipt,
    "findMany",
    async (input: Prisma.CafeDailyStockReceiptFindManyArgs) => {
      assert.deepEqual(input.where?.product, {
        restaurantProductType: "RESALE",
      });
      return [];
    },
  );
  stub(prisma.cafeDailyStockReceipt, "create", async () => {
    writes++;
    return {};
  });
  stub(prisma.cafeDailyStock, "upsert", async () => {
    writes++;
    return {};
  });
  stub(prisma.cafeDailyStock, "deleteMany", async () => {
    writes++;
    return { count: 1 };
  });
  stub(prisma, "$transaction", async (operations: Promise<unknown>[]) =>
    Promise.all(operations),
  );
});
const get = () => fetch(`${base}?branchId=branch&date=2026-12-18`, { headers });
const mutate = (method: string, items: object[], receipts = false) =>
  fetch(base + (receipts ? "/receipts" : ""), {
    method,
    headers,
    body: JSON.stringify({ branchId: "branch", date: "2026-12-18", items }),
  });

test("daily stock excludes prepared products and services from rows, totals and negative warnings", async () => {
  const response = await get();
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(
    data.items.map((item: { productId: string }) => item.productId),
    ["water", "cake"],
  );
  assert.equal(data.totals.soldQty, 2);
  assert.equal(data.totals.remainingQty, 8);
  assert.equal(data.negativeCount, 0);
  assert.equal(data.unclassifiedCount, 1);
});
test("prepared, service and unclassified products cannot be received or saved as direct goods", async () => {
  for (const productId of ["coffee", "bubble", "room", "legacy"]) {
    assert.equal(
      (await mutate("POST", [{ productId, quantity: 2 }], true)).status,
      400,
    );
    assert.equal(
      (await mutate("PUT", [{ productId, openingQty: 1, wasteQty: 0 }])).status,
      400,
    );
  }
  assert.equal(writes, 0);
});
test("receipts and daily entries remain available for direct goods", async () => {
  assert.equal(
    (await mutate("POST", [{ productId: "water", quantity: 2 }], true)).status,
    201,
  );
  assert.equal(
    (await mutate("PUT", [{ productId: "cake", openingQty: 1, wasteQty: 0 }]))
      .status,
    200,
  );
  assert.equal(writes, 2);
});
test("foreign branches and unauthenticated requests remain inaccessible", async () => {
  assert.equal(
    (await fetch(base + "?branchId=branch&date=2026-12-18")).status,
    401,
  );
  organizationId = "other";
  assert.equal((await get()).status, 403);
});
