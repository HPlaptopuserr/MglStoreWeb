import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prisma } from "@mgl/database";
import {
  findStoreCheckoutRequest,
  lockStoreCheckoutRequest,
  parseStoreCheckoutIdentity,
  saveStoreCheckoutRequest,
  StoreCheckoutRequestError,
} from "./store-checkout-request.service";

const payload = {
  lines: [{ productId: "one", qty: 2 }],
  phone: "99112233",
  checkoutKey: "checkout-test-key-1234",
};

test("checkout identity canonicalizes object keys and rejects malformed keys", () => {
  assert.deepEqual(
    parseStoreCheckoutIdentity(payload),
    parseStoreCheckoutIdentity({
      checkoutKey: payload.checkoutKey,
      phone: payload.phone,
      lines: [{ qty: 2, productId: "one" }],
    }),
  );
  assert.equal(parseStoreCheckoutIdentity({ lines: [] }), null);
  assert.throws(
    () => parseStoreCheckoutIdentity({ checkoutKey: "short" }),
    StoreCheckoutRequestError,
  );
});

test("checkout retry replays all seller orders and rejects changed payload", async () => {
  const identity = parseStoreCheckoutIdentity(payload)!;
  const db = {
    storeCheckoutRequest: {
      findUnique: async ({
        where,
      }: {
        where: { customerId_checkoutKey: { customerId: string } };
      }) =>
        where.customerId_checkoutKey.customerId === "customer"
          ? {
              payloadHash: identity.payloadHash,
              orderIds: ["store-one", "store-two"],
            }
          : null,
    },
  } as unknown as Pick<Prisma.TransactionClient, "storeCheckoutRequest">;
  assert.deepEqual(await findStoreCheckoutRequest("customer", identity, db), [
    "store-one",
    "store-two",
  ]);
  assert.equal(
    await findStoreCheckoutRequest("another-customer", identity, db),
    null,
  );
  await assert.rejects(
    findStoreCheckoutRequest(
      "customer",
      parseStoreCheckoutIdentity({ ...payload, phone: "99000000" }),
      db,
    ),
    (error: unknown) =>
      error instanceof StoreCheckoutRequestError && error.status === 409,
  );
});

test("transaction lock precedes replay lookup and request record shares the transaction", async () => {
  const calls: string[] = [];
  const identity = parseStoreCheckoutIdentity(payload)!;
  const tx = {
    $executeRaw: async () => {
      calls.push("lock");
    },
    storeCheckoutRequest: {
      findUnique: async () => {
        calls.push("lookup");
        return null;
      },
      create: async ({
        data,
      }: {
        data: { orderIds: string[]; customerId: string; checkoutKey: string };
      }) => {
        calls.push("save");
        assert.deepEqual(data.orderIds, ["seller-one", "seller-two"]);
        assert.equal(data.customerId, "customer");
        assert.equal(data.checkoutKey, identity.key);
      },
    },
  } as unknown as Prisma.TransactionClient;
  assert.equal(await lockStoreCheckoutRequest(tx, "customer", identity), null);
  await saveStoreCheckoutRequest(tx, "customer", identity, [
    "seller-one",
    "seller-two",
  ]);
  assert.deepEqual(calls, ["lock", "lookup", "save"]);
});
