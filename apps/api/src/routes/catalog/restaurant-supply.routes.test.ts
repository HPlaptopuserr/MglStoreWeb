import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma, type Prisma } from "@mgl/database";
import type { SupplyMonth } from "@mgl/types";
import router from "./restaurant-supply.routes";
import { ensureSupplyMonth } from "../../services/supply-month-carry.service";

let server: Server;
let base: string;
let role = "OWNER";
let capabilities: string[] = [];
let ownedCount = 1;
const saved = new Map<
  string,
  { data: SupplyMonth; version: number; updatedAt: Date }
>();
const restores: Array<() => void> = [];
function stub(target: object, key: string, value: unknown) {
  const old: unknown = Reflect.get(target, key);
  Reflect.set(target, key, value);
  restores.push(() => {
    Reflect.set(target, key, old);
  });
}
const headers = {
  Authorization: `Bearer ${jwt.sign({ userId: "manager", role: "USER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
  "Content-Type": "application/json",
};
const data: SupplyMonth = {
  materials: [
    {
      id: "mutton",
      name: "Хонины мах",
      unit: "kg",
      openingQuantity: 0,
      receipts: [
        {
          id: "r",
          date: "2026-11-01",
          quantity: 150,
          unitPrice: 10000,
          supplier: "",
        },
      ],
      usages: [
        {
          id: "u",
          date: "2026-11-02",
          productId: "food",
          dishName: "Бууз",
          quantity: 130,
        },
      ],
    },
  ],
};
before(async () => {
  const app = express();
  app.use(express.json(), router);
  server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/restaurant/supply-month`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
afterEach(() => {
  while (restores.length) restores.pop()?.();
});
beforeEach(() => {
  role = "OWNER";
  capabilities = [];
  ownedCount = 1;
  saved.clear();
  stub(
    prisma.organizationMember,
    "findFirst",
    async (input: { where: { organizationId: string } }) =>
      input.where.organizationId === "store"
        ? { role, capabilities, organizationId: "store" }
        : null,
  );
  let transactionTail: Promise<unknown> = Promise.resolve();
  stub(
    prisma,
    "$transaction",
    (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
      const result = transactionTail.then(async () => {
        const snapshot = structuredClone(saved);
        try {
          return await run(prisma);
        } catch (error) {
          saved.clear();
          for (const [key, value] of snapshot) saved.set(key, value);
          throw error;
        }
      });
      transactionTail = result.catch(() => undefined);
      return result;
    },
  );
  stub(prisma, "$queryRaw", async () => []);
  stub(prisma.posSaleRecipeSnapshot, "groupBy", async () => []);
  stub(prisma.posSaleLine, "count", async () => 0);
  stub(prisma.posSaleRecipeSnapshot, "updateMany", async () => ({ count: 0 }));
  stub(
    prisma.restaurantSupplyMonth,
    "findUnique",
    async (input: {
      where: {
        organizationId_month: { organizationId: string; month: string };
      };
    }) => {
      const month = input.where.organizationId_month.month;
      const record = saved.get(month);
      return record ? { ...record, month } : null;
    },
  );
  stub(
    prisma.restaurantSupplyMonth,
    "findFirst",
    async (input: {
      where: { organizationId: string; month: { lt: string } };
    }) => {
      assert.equal(input.where.organizationId, "store");
      const month = [...saved.keys()]
        .filter((value) => value < input.where.month.lt)
        .sort()
        .at(-1);
      return month ? { ...saved.get(month)!, month } : null;
    },
  );
  stub(
    prisma.restaurantSupplyMonth,
    "create",
    async (input: {
      data: { organizationId: string; month: string; data: SupplyMonth };
    }) => {
      assert.equal(input.data.organizationId, "store");
      assert.equal(
        saved.has(input.data.month),
        false,
        "a month must be initialized once",
      );
      const record = {
        data: input.data.data,
        version: 1,
        updatedAt: new Date("2026-12-04T00:00:00Z"),
      };
      saved.set(input.data.month, record);
      return { ...record, month: input.data.month };
    },
  );
  stub(
    prisma.restaurantSupplyMonth,
    "upsert",
    async (input: {
      create: { month: string; data: SupplyMonth };
      update: { data: SupplyMonth };
    }) => {
      const previous = saved.get(input.create.month);
      const record = {
        data: input.update.data,
        version: (previous?.version ?? 0) + 1,
        updatedAt: new Date("2026-11-08T00:00:00Z"),
      };
      saved.set(input.create.month, record);
      return { ...record, month: input.create.month };
    },
  );
  stub(
    prisma.product,
    "count",
    async (input: { where: { organizationId: string } }) => {
      assert.equal(input.where.organizationId, "store");
      return ownedCount;
    },
  );
  stub(
    prisma.product,
    "findMany",
    async (input: Prisma.ProductFindManyArgs) => {
      assert.deepEqual(input.where, {
        organizationId: "store",
        restaurantProductType: "PREPARED",
        managedByWarehouseId: null,
        OR: [
          { deletedAt: null },
          { deletedAt: { not: null }, recipe: { isNot: null } },
        ],
      });
      return [
        {
          id: "food",
          name: "Бууз",
          isActive: false,
          deletedAt: null,
          kitchenStation: "HOT_KITCHEN",
          menuCategory: "HOT",
        },
      ];
    },
  );
  stub(prisma.inventoryLedger, "create", () => {
    throw new Error("Monthly manual report must never deduct POS inventory");
  });
  stub(prisma.product, "update", () => {
    throw new Error("Monthly report must never alter products");
  });
});
const url = (month = "2026-11", organizationId = "store") =>
  `${base}?organizationId=${organizationId}&month=${month}`;
const put = (payload: object, month = "2026-11", organizationId = "store") =>
  fetch(url(month, organizationId), {
    method: "PUT",
    headers,
    body: JSON.stringify(payload),
  });

test("owner saves 150 kg minus 130 kg as 20 kg and reopens it with server-calculated costs", async () => {
  const response = await put({
    data,
    expectedVersion: 0,
    totalPurchaseCost: 1,
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.summary[0].remainingQuantity, 20);
  assert.equal(result.totalPurchaseCost, 1500000);
  assert.equal(result.version, 1);
  const read = await fetch(url(), { headers });
  assert.equal(read.headers.get("cache-control"), "no-store");
  assert.deepEqual((await read.json()).data, data);
});
test("anonymous, cashier, chef, stock staff and another organization's members cannot access the monthly costs", async () => {
  assert.equal((await fetch(url())).status, 401);
  for (const caps of [
    [],
    ["POS_CASHIER"],
    ["KITCHEN_CHEF"],
    ["STOCK_MANAGER"],
  ]) {
    role = "STAFF";
    capabilities = caps;
    assert.equal((await fetch(url(), { headers })).status, 403);
    assert.equal((await put({ data, expectedVersion: 0 })).status, 403);
  }
  role = "OWNER";
  assert.equal((await fetch(url("2026-11", "other"), { headers })).status, 403);
  assert.equal(saved.size, 0);
});
test("stale updates cannot replace newer monthly supply entries", async () => {
  assert.equal((await put({ data, expectedVersion: 0 })).status, 200);
  assert.equal(
    (await put({ data: { materials: [] }, expectedVersion: 0 })).status,
    409,
  );
  assert.deepEqual(saved.get("2026-11")?.data, data);
});
test("a new month automatically carries closing quantity and unit cost exactly once", async () => {
  assert.equal((await put({ data, expectedVersion: 0 })).status, 200);
  const result = await (await fetch(url("2026-12"), { headers })).json();
  assert.equal(result.version, 1);
  assert.deepEqual(result.data.materials[0], {
    id: "mutton",
    name: "Хонины мах",
    unit: "kg",
    openingQuantity: 20,
    openingUnitPrice: 10000,
    receipts: [],
    usages: [],
  });
  const reopened = await (await fetch(url("2026-12"), { headers })).json();
  assert.deepEqual(reopened.data, result.data);
  assert.equal(reopened.version, 1);
  assert.deepEqual(saved.get("2026-11")?.data, data);
  assert.equal(saved.size, 2);
});

test("already saved next-month openings are preserved, including an explicitly empty month", async () => {
  saved.set("2026-12", {
    data: { materials: [] },
    version: 5,
    updatedAt: new Date(),
  });
  assert.equal((await put({ data, expectedVersion: 0 })).status, 200);
  const result = await (await fetch(url("2026-12"), { headers })).json();
  assert.equal(result.version, 5);
  assert.deepEqual(result.data.materials, []);
});

test("stale clients cannot overwrite an opening initialized automatically", async () => {
  assert.equal((await put({ data, expectedVersion: 0 })).status, 200);
  const response = await put(
    { data: { materials: [] }, expectedVersion: 0 },
    "2026-12",
  );
  assert.equal(response.status, 409);
  assert.equal(saved.has("2026-12"), false);
  const result = await (await fetch(url("2026-12"), { headers })).json();
  assert.equal(result.data.materials[0].openingQuantity, 20);
});

test("skipped months and December-to-January keep quantities and bindings without copying receipts", async () => {
  const source = structuredClone(data);
  source.materials[0].receipts[0].date = "2026-09-01";
  source.materials[0].usages[0].date = "2026-09-02";
  source.posBindings = [
    {
      productId: "food",
      ingredientIndex: 0,
      ingredientName: "Мах",
      materialId: "mutton",
      unit: "kg",
    },
  ];
  saved.set("2026-09", { data: source, version: 1, updatedAt: new Date() });
  const result = await ensureSupplyMonth(
    prisma,
    "store",
    "2027-01",
    new Date("2027-01-01T00:00:00Z"),
  );
  assert.ok(result);
  assert.deepEqual(
    [...saved.keys()],
    ["2026-09", "2026-10", "2026-11", "2026-12", "2027-01"],
  );
  assert.equal(saved.get("2027-01")?.data.materials[0].openingQuantity, 20);
  assert.deepEqual(saved.get("2027-01")?.data.posBindings, source.posBindings);
  assert.deepEqual(saved.get("2027-01")?.data.materials[0].receipts, []);
});

test("future months are not seeded with an unfinished current month's balance", async () => {
  saved.set("2026-11", { data, version: 1, updatedAt: new Date() });
  assert.equal(
    await ensureSupplyMonth(
      prisma,
      "store",
      "2026-12",
      new Date("2026-11-30T15:59:59Z"),
    ),
    null,
  );
  assert.equal(saved.size, 1);
  assert.ok(
    await ensureSupplyMonth(
      prisma,
      "store",
      "2026-12",
      new Date("2026-11-30T16:00:00Z"),
    ),
  );
});

test("negative balances start at zero, while positive stock carries forward independently", async () => {
  const negative = structuredClone(data);
  negative.materials[0].usages[0].quantity = 151;
  negative.materials.push({
    id: "salt",
    name: "Давс",
    unit: "kg",
    openingQuantity: 3,
    openingUnitPrice: 2000,
    receipts: [],
    usages: [],
  });
  saved.set("2026-11", { data: negative, version: 1, updatedAt: new Date() });
  const response = await fetch(url("2026-12"), { headers });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.data.pendingCarry, undefined);
  assert.equal(result.data.materials[0].openingQuantity, 0);
  assert.equal(result.data.materials[0].openingUnitPrice, null);
  assert.equal(result.data.materials[1].openingQuantity, 3);
  assert.equal(result.data.materials[1].openingUnitPrice, 2000);
  const previous = await (await fetch(url("2026-11"), { headers })).json();
  assert.equal(previous.summary[0].remainingQuantity, -1);
});

test("missing sale recipes leave editable zero openings without a pending lock", async () => {
  saved.set("2026-11", { data, version: 1, updatedAt: new Date() });
  stub(prisma.posSaleLine, "count", async () => 1);
  const response = await fetch(url("2026-12"), { headers });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.data.pendingCarry, undefined);
  assert.equal(result.data.materials[0].openingQuantity, 0);
  assert.equal(result.data.materials[0].openingUnitPrice, null);
});

test("foreign product references and dates outside the selected month are rejected", async () => {
  ownedCount = 0;
  assert.equal((await put({ data, expectedVersion: 0 })).status, 409);
  ownedCount = 1;
  assert.equal(
    (await put({ data, expectedVersion: 0 }, "2026-12")).status,
    400,
  );
  assert.equal((await fetch(url("2026-13"), { headers })).status, 400);
  assert.equal(saved.size, 0);
});

test("monthly material balances include mapped POS recipe portions and preserve bindings for older clients", async () => {
  const recipe = {
    kind: "FOOD",
    yieldQuantity: 1,
    servingLabel: "1 порц",
    laborCost: 0,
    overheadCost: 0,
    instructions: "",
    ingredients: [
      {
        name: "Мах",
        quantity: 200,
        unit: "g",
        packageQuantity: 1,
        packageUnit: "kg",
        packagePrice: null,
      },
    ],
  };
  stub(
    prisma.posSaleRecipeSnapshot,
    "groupBy",
    async (input: {
      where: {
        saleLine: {
          sale: { organizationId: string; status: string; voidedAt: null };
        };
      };
    }) => {
      assert.equal(input.where.saleLine.sale.organizationId, "store");
      assert.equal(input.where.saleLine.sale.status, "COMPLETED");
      assert.equal(input.where.saleLine.sale.voidedAt, null);
      return [
        {
          productId: "food",
          productName: "Бууз",
          recipeVersion: 1,
          bindings: null,
          recipe,
          _sum: { servings: 50 },
        },
      ];
    },
  );
  const value = structuredClone(data);
  value.materials[0].usages = [];
  value.posBindings = [
    {
      productId: "food",
      ingredientIndex: 0,
      ingredientName: "Мах",
      materialId: "mutton",
      unit: "kg",
    },
  ];
  const response = await put({ data: value, expectedVersion: 0 });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.summary[0].posUsedQuantity, 10);
  assert.equal(result.summary[0].remainingQuantity, 140);
  const olderClientData = { materials: value.materials };
  const older = await put({ data: olderClientData, expectedVersion: 1 });
  assert.equal(older.status, 200);
  assert.deepEqual((await older.json()).data.posBindings, value.posBindings);
});

test("materials referenced by completed sale snapshots cannot be deleted or change units", async () => {
  stub(prisma.posSaleRecipeSnapshot, "groupBy", async () => [
    {
      productId: "food",
      productName: "Бууз",
      recipeVersion: 1,
      recipe: {
        kind: "FOOD",
        yieldQuantity: 1,
        servingLabel: "1 порц",
        laborCost: 0,
        overheadCost: 0,
        instructions: "",
        ingredients: [
          {
            name: "Мах",
            quantity: 200,
            unit: "g",
            packageQuantity: 1,
            packageUnit: "kg",
            packagePrice: null,
          },
        ],
      },
      bindings: [
        {
          productId: "food",
          ingredientIndex: 0,
          ingredientName: "Мах",
          materialId: "mutton",
          unit: "kg",
        },
      ],
      _sum: { servings: 50 },
    },
  ]);
  assert.equal(
    (
      await put({
        data: { materials: [], posBindings: [] },
        expectedVersion: 0,
      })
    ).status,
    409,
  );
  const wrongUnit = structuredClone(data);
  wrongUnit.materials[0].unit = "l";
  assert.equal(
    (await put({ data: wrongUnit, expectedVersion: 0 })).status,
    409,
  );
  assert.equal(saved.size, 0);
});

test("saved material names are editable by id, but units stay fixed", async () => {
  assert.equal((await put({ data, expectedVersion: 0 })).status, 200);
  const renamed = structuredClone(data);
  renamed.materials[0].name = "Үхрийн мах";
  assert.equal((await put({ data: renamed, expectedVersion: 1 })).status, 200);
  const changedUnit = structuredClone(renamed);
  changedUnit.materials[0].unit = "l";
  assert.equal(
    (await put({ data: changedUnit, expectedVersion: 2 })).status,
    409,
  );
  assert.equal(saved.get("2026-11")?.version, 2);
  const edited = structuredClone(renamed);
  edited.materials[0].receipts[0].unitPrice = 12000;
  edited.materials.push({
    id: "carrot",
    name: "Лууван",
    unit: "kg",
    openingQuantity: 70,
    receipts: [],
    usages: [],
  });
  assert.equal((await put({ data: edited, expectedVersion: 2 })).status, 200);
  assert.equal(
    saved.get("2026-11")?.data.materials[0].name,
    renamed.materials[0].name,
  );
  assert.equal(
    saved.get("2026-11")?.data.materials[0].receipts[0].unitPrice,
    12000,
  );
  const renamedNew = structuredClone(edited);
  renamedNew.materials[1].name = "Төмс";
  assert.equal(
    (await put({ data: renamedNew, expectedVersion: 3 })).status,
    200,
  );
  assert.equal(saved.get("2026-11")?.data.materials[1].name, "Төмс");
  assert.equal(saved.get("2026-11")?.data.materials[0].id, "mutton");
});

test("a paused dish keeps its recipe link until it is removed from the menu", async () => {
  assert.equal((await put({ data, expectedVersion: 0 })).status, 200);
  const response = await fetch(url(), { headers });
  assert.equal((await response.json()).products[0].isActive, false);
  const recipe = {
    kind: "FOOD",
    yieldQuantity: 1,
    servingLabel: "1 порц",
    laborCost: 0,
    overheadCost: 0,
    instructions: "",
    ingredients: [
      {
        materialId: "mutton",
        name: "Хонины мах",
        quantity: 200,
        unit: "g",
        packageQuantity: 1,
        packageUnit: "kg",
        packagePrice: null,
      },
    ],
  };
  let archived = false;
  stub(
    prisma.productRecipe,
    "findMany",
    async (args: Prisma.ProductRecipeFindManyArgs) => {
      assert.deepEqual(args.where?.product, {
        organizationId: "store",
        deletedAt: null,
      });
      return archived ? [] : [{ data: recipe }];
    },
  );
  assert.equal(
    (await put({ data: { materials: [] }, expectedVersion: 1 })).status,
    409,
  );
  assert.equal(saved.get("2026-11")?.version, 1);
  archived = true;
  stub(prisma.posSaleRecipeSnapshot, "groupBy", async () => [
    {
      productId: "food",
      productName: "Бууз",
      recipeVersion: 1,
      recipe,
      bindings: null,
      _sum: { servings: 1 },
    },
  ]);
  assert.equal(
    (await put({ data: { materials: [] }, expectedVersion: 1 })).status,
    409,
    "a sale awaiting its material snapshot still needs the ingredient",
  );
  stub(prisma.posSaleRecipeSnapshot, "groupBy", async () => []);
  assert.equal(
    (await put({ data: { materials: [] }, expectedVersion: 1 })).status,
    200,
  );
});

test("material unit prices persist and older clients cannot silently erase them", async () => {
  const priced = structuredClone(data);
  priced.materials[0].openingQuantity = 60;
  priced.materials[0].openingUnitPrice = 18000;
  assert.equal((await put({ data: priced, expectedVersion: 0 })).status, 200);
  const reopened = await (await fetch(url(), { headers })).json();
  assert.equal(reopened.data.materials[0].openingUnitPrice, 18000);
  const oldClient = structuredClone(priced);
  delete oldClient.materials[0].openingUnitPrice;
  assert.equal(
    (await put({ data: oldClient, expectedVersion: 1 })).status,
    200,
  );
  assert.equal(saved.get("2026-11")?.data.materials[0].openingUnitPrice, 18000);
  priced.materials[0].openingUnitPrice = null;
  assert.equal((await put({ data: priced, expectedVersion: 2 })).status, 200);
  assert.equal(saved.get("2026-11")?.data.materials[0].openingUnitPrice, null);
});

test("simultaneous first reads initialize the next month once", async () => {
  saved.set("2026-11", { data, version: 1, updatedAt: new Date() });
  const responses = await Promise.all([
    fetch(url("2026-12"), { headers }),
    fetch(url("2026-12"), { headers }),
  ]);
  assert.deepEqual(
    responses.map((response) => response.status),
    [200, 200],
  );
  const payloads = await Promise.all(
    responses.map((response) => response.json()),
  );
  assert.equal(saved.size, 2);
  assert.equal(payloads[0].version, 1);
  assert.deepEqual(payloads[0].data, payloads[1].data);
});

test("station and category survive carry and older saves, and an explicit reset restores automatic grouping", async () => {
  const categorized = structuredClone(data);
  categorized.materials[0].category = "KITCHEN";
  assert.equal(
    (await put({ data: categorized, expectedVersion: 0 })).status,
    200,
  );
  assert.equal((await put({ data, expectedVersion: 1 })).status, 200);
  const next = await (await fetch(url("2026-12"), { headers })).json();
  assert.equal(next.products[0].kitchenStation, "HOT_KITCHEN");
  assert.equal(next.products[0].menuCategory, "HOT");
  assert.equal(next.data.materials[0].category, "KITCHEN");
  const reset: SupplyMonth = next.data;
  reset.materials[0].category = null;
  const response = await put(
    { data: reset, expectedVersion: next.version },
    "2026-12",
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.materials[0].category, null);
  const invalid = { ...data.materials[0], category: "unknown" };
  assert.equal(
    (await put({ data: { materials: [invalid] }, expectedVersion: 2 })).status,
    400,
  );
});

test("closing balances include prior-month POS recipe consumption", async () => {
  saved.set("2026-11", { data, version: 1, updatedAt: new Date() });
  const recipe = {
    kind: "FOOD",
    yieldQuantity: 1,
    servingLabel: "1 порц",
    laborCost: 0,
    overheadCost: 0,
    instructions: "",
    ingredients: [
      {
        name: "Мах",
        quantity: 200,
        unit: "g",
        packageQuantity: 1,
        packageUnit: "kg",
        packagePrice: 10000,
      },
    ],
  };
  const bindings = [
    {
      productId: "food",
      ingredientIndex: 0,
      ingredientName: "Мах",
      materialId: "mutton",
      unit: "kg",
    },
  ];
  stub(
    prisma.posSaleRecipeSnapshot,
    "groupBy",
    async (input: {
      where: {
        bindings?: unknown;
        saleLine: { sale: { createdAt: { gte: Date } } };
      };
    }) => {
      if (
        input.where.bindings ||
        !input.where.saleLine.sale.createdAt.gte
          .toISOString()
          .startsWith("2026-10-31")
      )
        return [];
      return [
        {
          productId: "food",
          productName: "Бууз",
          recipeVersion: 1,
          recipe,
          bindings,
          _sum: { servings: 10 },
        },
      ];
    },
  );
  const response = await fetch(url("2026-12"), { headers });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.data.materials[0].openingQuantity, 18);
  assert.equal(result.summary[0].remainingQuantity, 18);
});

test("POS sales made before opening the new month's screen are linked before totals are returned", async () => {
  saved.set("2026-11", { data, version: 1, updatedAt: new Date() });
  const recipe = {
    kind: "FOOD",
    yieldQuantity: 1,
    servingLabel: "1 порц",
    laborCost: 0,
    overheadCost: 0,
    instructions: "",
    ingredients: [
      {
        name: "Хонины мах",
        materialId: "mutton",
        quantity: 200,
        unit: "g",
        packageQuantity: 1,
        packageUnit: "kg",
        packagePrice: 10000,
      },
    ],
  };
  const bindings = [
    {
      productId: "food",
      ingredientIndex: 0,
      ingredientName: "Хонины мах",
      materialId: "mutton",
      unit: "kg",
    },
  ];
  let bound = false;
  stub(
    prisma.posSaleRecipeSnapshot,
    "groupBy",
    async (input: {
      where: {
        bindings?: unknown;
        saleLine: { sale: { createdAt: { gte: Date } } };
      };
    }) => {
      if (
        !input.where.saleLine.sale.createdAt.gte
          .toISOString()
          .startsWith("2026-11-30")
      )
        return [];
      if (input.where.bindings)
        return [{ productId: "food", recipeVersion: 1, recipe }];
      return [
        {
          productId: "food",
          productName: "Бууз",
          recipeVersion: 1,
          recipe,
          bindings: bound ? bindings : null,
          _sum: { servings: 2 },
        },
      ];
    },
  );
  stub(prisma.posSaleRecipeSnapshot, "updateMany", async () => {
    bound = true;
    return { count: 2 };
  });
  const response = await fetch(url("2026-12"), { headers });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(bound, true);
  assert.equal(result.data.materials[0].openingQuantity, 20);
  assert.equal(result.summary[0].remainingQuantity, 19.6);
});

test("an incomplete intervening month starts subsequent months at zero", async () => {
  const source = structuredClone(data);
  source.materials[0].receipts[0].date = "2026-09-01";
  source.materials[0].usages[0].date = "2026-09-02";
  saved.set("2026-09", { data: source, version: 1, updatedAt: new Date() });
  stub(
    prisma.posSaleLine,
    "count",
    async (input: { where: { sale: { createdAt: { gte: Date } } } }) =>
      input.where.sale.createdAt.gte.toISOString().startsWith("2026-09-30")
        ? 1
        : 0,
  );
  assert.equal((await fetch(url("2026-12"), { headers })).status, 200);
  assert.deepEqual(
    [...saved.keys()],
    ["2026-09", "2026-10", "2026-11", "2026-12"],
  );
  assert.equal(saved.get("2026-12")?.data.pendingCarry, undefined);
  assert.equal(saved.get("2026-12")?.data.materials[0].openingQuantity, 0);
});

test("a manual opening survives earlier corrections, with receipts and usages intact", async () => {
  const previous = structuredClone(data);
  previous.materials[0].category = "KITCHEN";
  saved.set("2026-11", { data: previous, version: 1, updatedAt: new Date() });
  let incomplete = true;
  stub(prisma.posSaleLine, "count", async () => (incomplete ? 1 : 0));
  const initial = await (await fetch(url("2026-12"), { headers })).json();
  const draft: SupplyMonth = structuredClone(initial.data);
  assert.equal(draft.materials[0].category, "KITCHEN");
  draft.materials[0].category = "SHARED";
  draft.materials[0].openingQuantity = 5;
  draft.materials[0].openingUnitPrice = 9500;
  draft.materials[0].receipts = [
    {
      id: "dec-r",
      date: "2026-12-02",
      quantity: 10,
      unitPrice: 12000,
      supplier: "",
    },
  ];
  draft.materials[0].usages = [
    {
      id: "dec-u",
      date: "2026-12-03",
      quantity: 2,
      productId: null,
      dishName: "Хоол",
    },
  ];
  draft.materials.push({
    id: "salt",
    name: "Давс",
    unit: "kg",
    openingQuantity: 0,
    receipts: [],
    usages: [],
  });
  const response = await put(
    { data: draft, expectedVersion: initial.version },
    "2026-12",
  );
  assert.equal(response.status, 200);
  const written = await response.json();
  assert.equal(written.data.pendingCarry, undefined);
  assert.equal(written.summary[0].remainingQuantity, 13);
  incomplete = false;
  const finalized = await (await fetch(url("2026-12"), { headers })).json();
  assert.equal(finalized.data.pendingCarry, undefined);
  assert.equal(finalized.data.materials[0].openingQuantity, 5);
  assert.equal(finalized.data.materials[0].category, "SHARED");
  assert.equal(finalized.data.materials[0].openingUnitPrice, 9500);
  assert.deepEqual(
    finalized.data.materials[0].receipts,
    draft.materials[0].receipts,
  );
  assert.deepEqual(
    finalized.data.materials[0].usages,
    draft.materials[0].usages,
  );
  assert.equal(finalized.data.materials[1].id, "salt");
  assert.equal(finalized.summary[0].remainingQuantity, 13);
  assert.equal(finalized.version, written.version);
  const again = await (await fetch(url("2026-12"), { headers })).json();
  assert.deepEqual(again, finalized);
  // A stale editor cannot replace the user's opening.
  assert.equal(
    (
      await put(
        { data: initial.data, expectedVersion: initial.version },
        "2026-12",
      )
    ).status,
    409,
  );
});

test("a month saved with a legacy carry marker accepts a manual opening and price", async () => {
  saved.set("2026-11", { data, version: 1, updatedAt: new Date() });
  const existing = structuredClone(data);
  existing.materials[0].receipts = [];
  existing.materials[0].usages = [];
  existing.pendingCarry = {
    fromMonth: "2026-11",
    message: "Өмнөх сарын тооцоо дутуу",
  };
  saved.set("2026-12", { data: existing, version: 4, updatedAt: new Date() });
  const initial = await (await fetch(url("2026-12"), { headers })).json();
  assert.equal(initial.version, 4);
  assert.equal(initial.data.pendingCarry, undefined);
  initial.data.materials[0].openingQuantity = 999;
  initial.data.materials[0].openingUnitPrice = 8000;
  assert.equal(
    (
      await put(
        { data: initial.data, expectedVersion: initial.version },
        "2026-12",
      )
    ).status,
    200,
  );
  assert.equal(saved.get("2026-12")?.data.materials[0].openingQuantity, 999);
  assert.equal(saved.get("2026-12")?.data.materials[0].openingUnitPrice, 8000);
  assert.equal(saved.get("2026-12")?.data.pendingCarry, undefined);
});

test("a later correction never replaces openings in skipped months", async () => {
  const source = structuredClone(data);
  source.materials[0].receipts[0].date = "2026-09-01";
  source.materials[0].usages[0].date = "2026-09-02";
  saved.set("2026-09", { data: source, version: 1, updatedAt: new Date() });
  let incomplete = true;
  stub(prisma.posSaleLine, "count", async () => (incomplete ? 1 : 0));
  assert.equal((await fetch(url("2026-12"), { headers })).status, 200);
  assert.equal(saved.get("2026-12")?.data.pendingCarry, undefined);
  incomplete = false;
  const finalized = await (await fetch(url("2026-12"), { headers })).json();
  assert.equal(finalized.data.pendingCarry, undefined);
  assert.equal(finalized.data.materials[0].openingQuantity, 0);
  for (const month of ["2026-10", "2026-11", "2026-12"]) {
    assert.equal(saved.get(month)?.data.pendingCarry, undefined);
    assert.equal(saved.get(month)?.data.materials[0].openingQuantity, 0);
  }
});

test("unmapped prior-month recipe snapshots do not block receiving stock in the new month", async () => {
  saved.set("2026-11", { data, version: 1, updatedAt: new Date() });
  stub(
    prisma.posSaleRecipeSnapshot,
    "groupBy",
    async (input: {
      where: {
        bindings?: unknown;
        saleLine: { sale: { createdAt: { gte: Date } } };
      };
    }) => {
      if (
        input.where.bindings ||
        input.where.saleLine.sale.createdAt.gte.toISOString() !==
          "2026-10-31T16:00:00.000Z"
      )
        return [];
      return [
        {
          productId: "food",
          productName: "Бууз",
          recipeVersion: 1,
          recipe: {
            kind: "FOOD",
            yieldQuantity: 1,
            servingLabel: "1 порц",
            laborCost: 0,
            overheadCost: 0,
            instructions: "",
            ingredients: [
              {
                name: "Мах",
                quantity: 200,
                unit: "g",
                packageQuantity: 1,
                packageUnit: "kg",
                packagePrice: null,
              },
            ],
          },
          bindings: null,
          _sum: { servings: 2 },
        },
      ];
    },
  );
  const response = await fetch(url("2026-12"), { headers });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.data.pendingCarry, undefined);
  assert.equal(result.data.materials[0].openingQuantity, 0);
  result.data.materials[0].receipts = [
    {
      id: "new-r",
      date: "2026-12-01",
      quantity: 5,
      unitPrice: 10000,
      supplier: "",
    },
  ];
  const received = await put(
    { data: result.data, expectedVersion: result.version },
    "2026-12",
  );
  assert.equal(received.status, 200);
  assert.equal((await received.json()).summary[0].receivedQuantity, 5);
});

test("a malformed previous month leaves the new month editable", async () => {
  saved.set("2026-11", {
    data: { materials: [] },
    version: 1,
    updatedAt: new Date(),
  });
  // Simulate legacy persisted JSON that no longer passes domain validation.
  Reflect.set(saved.get("2026-11")!.data, "materials", null);
  const response = await fetch(url("2026-12"), { headers });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.data.pendingCarry, undefined);
  result.data.materials = [
    {
      id: "salt",
      name: "Давс",
      unit: "kg",
      openingQuantity: 0,
      receipts: [
        {
          id: "salt-r",
          date: "2026-12-01",
          quantity: 5,
          unitPrice: 2000,
          supplier: "",
        },
      ],
      usages: [],
    },
  ];
  assert.equal(
    (
      await put(
        { data: result.data, expectedVersion: result.version },
        "2026-12",
      )
    ).status,
    200,
  );
});

test("invalid prior-month POS snapshot data leaves an editable zero opening", async () => {
  saved.set("2026-11", { data, version: 1, updatedAt: new Date() });
  stub(
    prisma.posSaleRecipeSnapshot,
    "groupBy",
    async (input: {
      where: {
        bindings?: unknown;
        saleLine: { sale: { createdAt: { gte: Date } } };
      };
    }) => {
      if (
        input.where.bindings ||
        input.where.saleLine.sale.createdAt.gte.toISOString() !==
          "2026-10-31T16:00:00.000Z"
      )
        return [];
      return [
        {
          productId: "food",
          recipe: {},
          bindings: null,
          _sum: { servings: 1 },
        },
      ];
    },
  );
  const response = await fetch(url("2026-12"), { headers });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.data.pendingCarry, undefined);
  assert.equal(result.data.materials[0].openingQuantity, 0);
});

test("database failures remain errors and roll back month initialization", async () => {
  saved.set("2026-11", { data, version: 1, updatedAt: new Date() });
  stub(prisma.posSaleLine, "count", async () => {
    throw new Error("database unavailable");
  });
  await assert.rejects(
    () =>
      prisma.$transaction((tx) =>
        ensureSupplyMonth(
          tx,
          "store",
          "2026-12",
          new Date("2026-12-18T00:00:00Z"),
        ),
      ),
    /database unavailable/,
  );
  assert.equal(saved.has("2026-12"), false);
});

const resetNegative = (
  expectedVersion: number,
  materialId?: string,
  month = "2026-11",
) =>
  fetch(url(month).replace("supply-month?", "supply-month/reset-negative?"), {
    method: "POST",
    headers,
    body: JSON.stringify({
      expectedVersion,
      ...(materialId ? { materialId } : {}),
    }),
  });

test("negative POS consumption can be reset to zero once without changing sales, receipts or purchase costs", async () => {
  const source = structuredClone(data);
  saved.set("2026-11", { data: source, version: 1, updatedAt: new Date() });
  let servings = 150;
  stub(prisma.posSaleRecipeSnapshot, "groupBy", async () => [
    {
      productId: "food",
      productName: "Бууз",
      recipeVersion: 1,
      bindings: null,
      _sum: { servings },
      recipe: {
        kind: "FOOD",
        yieldQuantity: 1,
        servingLabel: "порц",
        laborCost: 0,
        overheadCost: 0,
        instructions: "",
        ingredients: [
          {
            name: "Мах",
            materialId: "mutton",
            quantity: 200,
            unit: "g",
            packageQuantity: 1,
            packageUnit: "kg",
            packagePrice: null,
          },
        ],
      },
    },
  ]);
  const response = await resetNegative(1);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.summary[0].remainingQuantity, 0);
  assert.equal(result.summary[0].usedQuantity, 160);
  assert.equal(result.summary[0].posUsedQuantity, 30);
  assert.equal(result.summary[0].adjustedQuantity, 10);
  assert.equal(result.totalPurchaseCost, 1500000);
  assert.equal(result.summary[0].unitCost, null);
  assert.deepEqual(
    result.data.materials[0].receipts,
    source.materials[0].receipts,
  );
  assert.deepEqual(result.data.materials[0].usages, source.materials[0].usages);
  assert.equal(result.data.materials[0].openingQuantity, 0);
  assert.equal(result.data.materials[0].adjustments[0].createdById, "manager");
  assert.equal(
    result.data.materials[0].adjustments[0].reason,
    "NEGATIVE_BALANCE_RESET",
  );
  assert.equal(result.resetCount, 1);
  assert.equal(result.version, 2);
  const repeated = await (await resetNegative(2)).json();
  assert.equal(repeated.resetCount, 0);
  assert.equal(repeated.version, 2);
  assert.equal(repeated.data.materials[0].adjustments.length, 1);
  assert.equal((await resetNegative(1)).status, 409);
  servings = 160;
  const newerSales = await (await fetch(url(), { headers })).json();
  assert.equal(newerSales.summary[0].remainingQuantity, -2);
  const second = await (await resetNegative(2)).json();
  assert.equal(second.summary[0].remainingQuantity, 0);
  assert.equal(second.data.materials[0].adjustments.length, 2);
  assert.equal(second.data.materials[0].adjustments[1].quantity, 2);
});

test("single-material and bulk resets preserve positive balances on legacy months", async () => {
  const source = structuredClone(data);
  source.pendingCarry = {
    fromMonth: "2026-10",
    message: "Өмнөх сарын тооцоо дутуу",
  };
  source.materials[0].usages[0].quantity = 160;
  source.materials.push({
    id: "flour",
    name: "Гурил",
    unit: "kg",
    openingQuantity: 0,
    receipts: [],
    usages: [
      {
        id: "flour-u",
        date: "2026-11-02",
        quantity: 0.15,
        productId: null,
        dishName: "Хоол",
      },
    ],
  });
  source.materials.push({
    id: "salt",
    name: "Давс",
    unit: "kg",
    openingQuantity: 5,
    receipts: [],
    usages: [],
  });
  saved.set("2026-11", { data: source, version: 1, updatedAt: new Date() });
  const one = await (await resetNegative(1, "flour")).json();
  assert.deepEqual(
    one.summary.map(
      (row: { remainingQuantity: number }) => row.remainingQuantity,
    ),
    [-10, 0, 5],
  );
  assert.equal(one.data.materials[1].adjustments[0].quantity, 0.15);
  assert.equal(one.data.pendingCarry, undefined);
  const all = await (await resetNegative(2)).json();
  assert.deepEqual(
    all.summary.map(
      (row: { remainingQuantity: number }) => row.remainingQuantity,
    ),
    [0, 0, 5],
  );
  assert.equal(all.data.materials[2].adjustments, undefined);
  assert.equal(all.data.pendingCarry, undefined);
});

test("normal saves preserve server adjustments even when clients omit or forge them", async () => {
  const source = structuredClone(data);
  source.materials[0].usages[0].quantity = 160;
  saved.set("2026-11", { data: source, version: 1, updatedAt: new Date() });
  const zeroed = await (await resetNegative(1)).json();
  const audit = structuredClone(zeroed.data.materials[0].adjustments);
  delete zeroed.data.materials[0].adjustments;
  const omitted = await put({ data: zeroed.data, expectedVersion: 2 });
  assert.equal(omitted.status, 200);
  const retained = await omitted.json();
  assert.equal(retained.summary[0].remainingQuantity, 0);
  assert.deepEqual(retained.data.materials[0].adjustments, audit);
  retained.data.materials[0].adjustments[0].quantity = 999;
  const forged = await put({ data: retained.data, expectedVersion: 3 });
  assert.equal(forged.status, 200);
  assert.deepEqual((await forged.json()).data.materials[0].adjustments, audit);
  assert.equal(
    (await put({ data: { materials: [] }, expectedVersion: 4 })).status,
    409,
  );
});

test("stock resets reject unauthorized users, invalid versions and nonexistent materials", async () => {
  saved.set("2026-11", { data, version: 1, updatedAt: new Date() });
  assert.equal(
    (
      await fetch(
        url().replace("supply-month?", "supply-month/reset-negative?"),
        { method: "POST" },
      )
    ).status,
    401,
  );
  role = "STAFF";
  capabilities = ["POS_CASHIER"];
  assert.equal((await resetNegative(1)).status, 403);
  role = "OWNER";
  capabilities = [];
  assert.equal((await resetNegative(-1)).status, 400);
  assert.equal((await resetNegative(1, "unknown")).status, 409);
  assert.equal(saved.get("2026-11")?.version, 1);
});

test("a reset is carried into the next opening once without copying adjustment history", async () => {
  const source = structuredClone(data);
  source.materials[0].usages[0].quantity = 160;
  saved.set("2026-11", { data: source, version: 1, updatedAt: new Date() });
  assert.equal((await resetNegative(1)).status, 200);
  const next = await (await fetch(url("2026-12"), { headers })).json();
  assert.equal(next.summary[0].remainingQuantity, 0);
  assert.equal(next.data.materials[0].openingQuantity, 0);
  assert.equal(next.data.materials[0].adjustments, undefined);
  assert.equal(saved.get("2026-11")?.data.materials[0].adjustments?.length, 1);
});
