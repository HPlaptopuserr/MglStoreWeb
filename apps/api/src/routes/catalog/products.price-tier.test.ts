import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma, type Prisma } from "@mgl/database";
import type { ProductPriceTier } from "@mgl/types";
import router from "./products.routes";

const fixture = () => ({
  id: "product",
  organizationId: "store",
  managedByWarehouseId: null,
  name: "Test product",
  price: 777,
  costPrice: null as number | null,
  priceTier: null as ProductPriceTier | null,
  supplyType: "IN_STOCK",
  unit: "pcs",
  stock: 0,
  lowStockThreshold: 5,
  deletedAt: null,
  taxType: "VAT_ABLE",
  classificationCode: "6212991",
  taxProductCode: null,
  isRestaurantMenuItem: false,
  isTakeawayAvailable: true,
  isSoldByPiece: false,
  pieceSmallPackSize: 3,
  pieceLargePackSize: 6,
  pieceSmallPackFee: 300,
  pieceLargePackFee: 800,
  takeawayPackagingFee: 0,
  preorderCapacity: null,
  preorderPriceCurrency: null as string | null,
  preorderPriceAmount: null as number | null,
  images: [],
  supplierDocument: null,
  warehouseInventories: [],
});
let stored = fixture();
let writes = 0;
let server: Server;
let base: string;
const restores: Array<() => void> = [];
function stub(target: object, key: string, replacement: unknown) {
  const original: unknown = Reflect.get(target, key);
  Reflect.set(target, key, replacement);
  restores.push(() => {
    Reflect.set(target, key, original);
  });
}
const headers = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${jwt.sign({ userId: "admin", role: "ADMIN" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
};
before(async () => {
  const app = express();
  app.use(express.json(), router);
  server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/products`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
afterEach(() => {
  while (restores.length) restores.pop()?.();
});
beforeEach(() => {
  stored = fixture();
  writes = 0;
  stub(
    prisma,
    "$transaction",
    async (run: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      run(prisma),
  );
  stub(prisma, "$queryRaw", async () => []);
  stub(prisma.siteSetting, "findUnique", async () => null);
  stub(prisma.product, "findUnique", async () => stored);
  stub(prisma.product, "findUniqueOrThrow", async () => stored);
  stub(prisma.product, "findMany", async () => [stored]);
  stub(prisma.product, "findFirst", async () => null);
  const write = async ({ data }: { data: Partial<typeof stored> }) => {
    writes++;
    stored = { ...stored, ...data, images: [], supplierDocument: null };
    return stored;
  };
  stub(prisma.product, "create", write);
  stub(prisma.product, "update", write);
  stub(prisma.businessCategory, "findUnique", async () => ({
    id: "category",
    name: "Category",
  }));
  stub(prisma.masterProduct, "findFirst", async () => ({
    id: "master",
    sourceProductId: "product",
  }));
  stub(prisma.masterProductAlias, "upsert", async () => ({}));
  stub(prisma.productSupplierDocument, "deleteMany", async () => ({
    count: 0,
  }));
  stub(prisma.warehouseInventory, "findFirst", async () => null);
  stub(prisma.warehouseInventory, "findUnique", async () => null);
  stub(prisma.warehouseInventory, "findMany", async () => []);
  stub(prisma.warehouseOrganization, "findFirst", async () => ({
    warehouseId: "warehouse",
  }));
  stub(
    prisma.warehouse,
    "findUnique",
    async ({ where }: { where: { catalogOrganizationId?: string } }) =>
      where.catalogOrganizationId
        ? null
        : {
            id: "warehouse",
            type: "VENDOR_INTERNAL",
            isActive: true,
            deletedAt: null,
            catalogOrganizationId: null,
            organizations: [{ organizationId: "store" }],
          },
  );
});

const create = (body: object) =>
  fetch(base, {
    method: "POST",
    headers,
    body: JSON.stringify({
      organizationId: "store",
      name: "Product",
      businessCategoryId: "category",
      masterProductId: "master",
      images: [],
      ...body,
    }),
  });
const update = (body: object) =>
  fetch(`${base}/product`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(body),
  });

test("creation persists each tier and replaces client prices using acquisition cost", async () => {
  for (const [priceTier, expected] of [
    ["A_PLUS", 30_000],
    ["A", 20_000],
    ["B", 15_000],
    ["C", 13_000],
    ["D", 12_000],
    ["F", 11_000],
  ] as const) {
    const response = await create({
      priceTier,
      costPrice: 10_000,
      price: 1,
      wholesalePrice: 8000,
    });
    assert.equal(response.status, 201, await response.clone().text());
    assert.equal(stored.price, expected);
    assert.equal(stored.priceTier, priceTier);
    const result = (await response.json()) as {
      priceTier: ProductPriceTier;
      wholesalePrice: number;
    };
    assert.equal(result.priceTier, priceTier);
    assert.equal(result.wholesalePrice, 8000);
  }
});

test("tier pricing can create a product without a manually entered sale price", async () => {
  assert.equal((await create({ priceTier: "C", costPrice: 100 })).status, 201);
  assert.equal(stored.price, 130);
});

test("missing, zero, negative or invalid costs and unknown tiers fail before writing", async () => {
  for (const costPrice of [
    undefined,
    null,
    "",
    0,
    -1,
    "Infinity",
    "100wrong",
  ]) {
    const response = await create({
      priceTier: "A_PLUS",
      costPrice,
      price: 900,
    });
    assert.equal(response.status, 400);
    assert.equal(writes, 0);
  }
  assert.equal(
    (await create({ priceTier: "E", costPrice: 100, price: 150 })).status,
    400,
  );
  assert.equal(writes, 0);
});

test("editing applies a new tier to the stored cost and recomputes when acquisition cost changes", async () => {
  stored.costPrice = 100.55;
  assert.equal((await update({ priceTier: "F", price: 1 })).status, 200);
  assert.equal(stored.priceTier, "F");
  assert.equal(stored.price, 110.61);
  assert.equal((await update({ costPrice: 200, price: 999 })).status, 200);
  assert.equal(stored.price, 220);
  assert.equal(stored.costPrice, 200);
});

test("editing rejects a tier with no valid purchase cost without overwriting the existing price", async () => {
  assert.equal((await update({ priceTier: "B" })).status, 400);
  assert.equal(stored.price, 777);
  assert.equal(writes, 0);
  stored.priceTier = "B";
  stored.costPrice = 100;
  for (const costPrice of [null, "", 0, -1, "NaN"]) {
    assert.equal((await update({ costPrice })).status, 400);
    assert.equal(stored.price, 777);
    assert.equal(writes, 0);
  }
});

test("manual pricing remains optional and clearing a tier allows a custom selling price", async () => {
  assert.equal((await create({ price: 950 })).status, 201);
  assert.equal(stored.priceTier, null);
  assert.equal(stored.price, 950);
  stored.priceTier = "A";
  stored.costPrice = 100;
  assert.equal(
    (await update({ priceTier: null, costPrice: null, price: 900 })).status,
    200,
  );
  assert.equal(stored.priceTier, null);
  assert.equal(stored.price, 900);
  assert.equal(stored.costPrice, null);
});

test("unrelated edits preserve the saved price and tier", async () => {
  stored.priceTier = "A";
  stored.costPrice = 100;
  assert.equal((await update({ name: "Renamed" })).status, 200);
  assert.equal(stored.price, 777);
  assert.equal(stored.priceTier, "A");
});

test("pausing and resuming a menu item updates only its availability", async () => {
  stored.isRestaurantMenuItem = true;
  stored.priceTier = "A";
  stored.costPrice = 100;
  const updates: unknown[] = [];
  stub(
    prisma.product,
    "update",
    async ({ data }: { data: { isActive: boolean } }) => {
      updates.push(data);
      return { id: stored.id, isActive: data.isActive };
    },
  );
  const change = (isActive: unknown) =>
    fetch(`${base}/product/availability`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ isActive }),
    });
  assert.equal((await change("false")).status, 400);
  assert.equal((await change(false)).status, 200);
  assert.equal((await change(true)).status, 200);
  assert.deepEqual(updates, [{ isActive: false }, { isActive: true }]);
});

test("preorders use tier prices in tögrög without adding currency conversion markups", async () => {
  stub(
    prisma.siteSetting,
    "findUnique",
    async ({ where }: { where: { key: string } }) =>
      where.key === "preorder-products-enabled-store"
        ? { value: "true" }
        : null,
  );
  const response = await create({
    priceTier: "A_PLUS",
    costPrice: 100,
    supplyType: "CHINA_PREORDER",
    preorderPriceCurrency: "USD",
    preorderPriceAmount: 900,
  });
  assert.equal(response.status, 201, await response.clone().text());
  assert.equal(stored.price, 300);
  assert.equal(stored.priceTier, "A_PLUS");
  assert.equal(stored.preorderPriceCurrency, null);
  stored.preorderPriceCurrency = "USD";
  stored.preorderPriceAmount = 100;
  assert.equal((await update({ priceTier: "B", price: 1 })).status, 200);
  assert.equal(stored.price, 150);
  assert.equal(stored.preorderPriceCurrency, null);
  assert.equal(stored.preorderPriceAmount, null);
  assert.equal(
    (
      await update({
        priceTier: null,
        price: 700,
        preorderPriceCurrency: "MNT",
      })
    ).status,
    200,
  );
  assert.equal(stored.priceTier, null);
  assert.equal(stored.price, 700);
});
