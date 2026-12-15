import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { prisma } from "@mgl/database";
import type { MglClubPosDiscountSnapshot } from "@mgl/types";
import {
  clubPosDiscountAuditId,
  listClubPosDiscounts,
  recordClubPosDiscount,
} from "./mgl-club-pos-discounts";

const restores: Array<() => void> = [];
function stub(target: object, key: string, replacement: unknown) {
  const previous: unknown = Reflect.get(target, key);
  Reflect.set(target, key, replacement);
  restores.push(() => {
    Reflect.set(target, key, previous);
  });
}
afterEach(() => {
  while (restores.length) restores.pop()?.();
});
const snapshot: MglClubPosDiscountSnapshot = {
  saleId: "sale",
  receiptNo: "POS-1",
  organizationId: "store",
  organizationName: "Store",
  branchName: "Branch",
  registerId: "register",
  cashierId: "cashier",
  cashierName: "cashier@local.test",
  membership: {
    phone: "90696900",
    name: "Member",
    tier: "GOLD",
    expiresAt: "2027-06-09T00:00:00Z",
  },
  percent: 25,
  subTotal: 100000,
  discountTotal: 25000,
  grandTotal: 75000,
  createdAt: "2026-12-09T00:00:00Z",
};
test("discount recording uses the caller transaction and preserves a single immutable snapshot per sale", async () => {
  let calls = 0;
  stub(
    prisma.auditLog,
    "upsert",
    async ({
      where,
      create,
      update,
    }: {
      where: { id: string };
      create: { userId: string; meta: unknown };
      update: object;
    }) => {
      assert.equal(where.id, clubPosDiscountAuditId(snapshot.saleId));
      assert.equal(create.userId, "cashier");
      assert.deepEqual(update, {});
      assert.deepEqual(create.meta, {
        event: "MGL_CLUB_POS_DISCOUNT_APPLIED",
        ...snapshot,
      });
      calls += 1;
      return {};
    },
  );
  await recordClubPosDiscount(prisma, snapshot);
  assert.equal(calls, 1);
});
test("invalid amounts and storage failures cannot silently omit the financial record", async () => {
  await assert.rejects(
    recordClubPosDiscount(prisma, { ...snapshot, discountTotal: 100001 }),
    /Invalid/,
  );
  stub(prisma.auditLog, "upsert", async () => {
    throw new Error("Storage failure");
  });
  await assert.rejects(
    recordClubPosDiscount(prisma, snapshot),
    /Storage failure/,
  );
});
test("history applies phone/store filters and reflects later voids and refunds without deleting evidence", async () => {
  stub(
    prisma.auditLog,
    "findMany",
    async ({ where }: { where: { AND: unknown[] } }) => {
      assert.equal(where.AND.length, 3);
      return ["COMPLETED", "VOIDED", "REFUNDED", "FOREIGN"].map((saleId) => ({
        id: clubPosDiscountAuditId(saleId),
        meta: { ...snapshot, saleId },
      }));
    },
  );
  stub(prisma.posSale, "findMany", async () => [
    {
      id: "COMPLETED",
      organizationId: "store",
      status: "COMPLETED",
      voidedAt: null,
    },
    {
      id: "VOIDED",
      organizationId: "store",
      status: "VOIDED",
      voidedAt: new Date(),
    },
    {
      id: "REFUNDED",
      organizationId: "store",
      status: "REFUNDED",
      voidedAt: null,
    },
    {
      id: "FOREIGN",
      organizationId: "other",
      status: "COMPLETED",
      voidedAt: null,
    },
  ]);
  const result = await listClubPosDiscounts({
    phone: "90696900",
    organizationId: "store",
  });
  assert.deepEqual(
    result.records.map((row) => row.status),
    ["COMPLETED", "VOIDED", "REFUNDED", "UNKNOWN"],
  );
  assert.equal(result.records[1]?.discountTotal, 25000);
  assert.equal(result.nextCursor, null);
});
test("history pagination uses deterministic audit IDs and limits each page to 100 entries", async () => {
  stub(prisma.auditLog, "findMany", async () =>
    Array.from({ length: 101 }, (_, index) => ({
      id: clubPosDiscountAuditId(String(index)),
      meta: { ...snapshot, saleId: String(index) },
    })),
  );
  stub(prisma.posSale, "findMany", async () => []);
  const result = await listClubPosDiscounts({});
  assert.equal(result.records.length, 100);
  assert.equal(result.nextCursor, clubPosDiscountAuditId("99"));
});
