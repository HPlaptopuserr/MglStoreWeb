import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import router from "./goods-receipts.routes";
import { JWT_SECRET } from "./_shared";

let server: Server;
let base: string;
const headers = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${jwt.sign({ userId: "cashier", organizationId: "store" }, JWT_SECRET)}`,
};

before(async () => {
  const app = express();
  app.use(express.json(), router);
  server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
const restored: Array<() => void> = [];
function stub(
  target: object,
  key: string,
  implementation: (...args: never[]) => unknown,
) {
  const previous: unknown = Reflect.get(target, key);
  const replacement = mock.fn(implementation);
  Reflect.set(target, key, replacement);
  restored.push(() => {
    Reflect.set(target, key, previous);
  });
  return replacement;
}
afterEach(() => {
  while (restored.length) restored.pop()?.();
  mock.restoreAll();
});
beforeEach(() => {
  stub(prisma.organization, "findUnique", async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    status: "ACTIVE",
    deletedAt: null,
  }));
  stub(prisma.user, "findUnique", async () => ({
    id: "cashier",
    role: "USER",
    isActive: true,
    deletedAt: null,
  }));
  stub(prisma.organizationMember, "findFirst", async () => ({
    organizationId: "store",
    role: "STAFF",
    capabilities: ["POS_CASHIER"],
  }));
});

type RegisterQuery = { select?: Record<string, unknown> };
/** POS authorization reads the register too; only the receipt handler selects its mode. */
const receiptLookups = (lookup: { mock: { calls: Array<{ arguments: unknown[] }> } }) =>
  lookup.mock.calls.filter(
    ({ arguments: [query] }) => (query as RegisterQuery).select?.mode,
  ).length;

const receive = (item: Record<string, unknown>) =>
  fetch(`${base}/pos/goods-receipts`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      registerId: "register",
      supplierName: "Supplier",
      items: [{ productId: "product", quantity: 1, unitCost: 100, ...item }],
    }),
  });

test("cashier sale price changes pass the receipt permission gate", async () => {
  const registerLookup = stub(
    prisma.posRegister,
    "findUnique",
    async () => null,
  );
  for (const salePrice of [0, 150, 1_000_000_000]) {
    const response = await receive({ salePrice });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).message, "POS касс олдсонгүй");
  }
  assert.equal(receiptLookups(registerLookup), 3);
});

test("cashier price changes still require access to the register organization", async () => {
  stub(prisma.posRegister, "findUnique", async () => ({
    id: "register",
    mode: "RETAIL",
    organizationId: "another-store",
    deletedAt: null,
    isActive: true,
  }));
  const response = await receive({ salePrice: 150 });
  assert.equal(response.status, 403);
  assert.equal(
    (await response.json()).message,
    "Энэ кассаар бараа хүлээн авах эрхгүй байна",
  );
});

test("cashiers cannot use receipt pricing to adopt products or change product metadata", async () => {
  const registerLookup = stub(
    prisma.posRegister,
    "findUnique",
    async () => null,
  );
  for (const item of [
    { productId: undefined, masterProductId: "master", salePrice: 150 },
    {
      salePrice: 150,
      productSnapshot: { name: "Replacement", unit: "pcs", price: 150 },
    },
  ]) {
    assert.equal((await receive(item)).status, 403);
  }
  assert.equal(receiptLookups(registerLookup), 0);
});

test("cashier receipt prices retain server validation", async () => {
  stub(prisma.posRegister, "findUnique", async () => null);
  for (const salePrice of [-1, 1_000_000_001, "invalid"]) {
    assert.equal((await receive({ salePrice })).status, 400);
  }
});
