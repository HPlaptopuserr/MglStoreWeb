import assert from "node:assert/strict";
import { test } from "node:test";
import type { OrgRole, Prisma } from "@mgl/database";
import { couponScope } from "./network-coupons";
import { CouponError } from "./network-coupon-input";

function database(role: OrgRole | null): Prisma.TransactionClient {
  return {
    organizationMember: { findFirst: async () => (role ? { role } : null) },
  } as unknown as Prisma.TransactionClient;
}
for (const role of ["OWNER", "GENERAL_DIRECTOR", "ADMIN"] as const) {
  test(`${role} may create and issue coupons`, async () => {
    const scope = await couponScope(database(role), "user", "org", "manage");
    assert.equal(scope.canManage, true);
  });
}
for (const role of ["STAFF", "VIEWER"] as const) {
  test(`${role} cannot create or issue coupons even through a direct API call`, async () => {
    await assert.rejects(
      couponScope(database(role), "user", "org", "manage"),
      (error: unknown) => error instanceof CouponError && error.status === 403,
    );
    assert.equal(
      (await couponScope(database(role), "user", "org", "read")).canManage,
      false,
    );
  });
}
test("a nonmember cannot create coupons", async () => {
  await assert.rejects(
    couponScope(database(null), "user", "org", "manage"),
    (error: unknown) => error instanceof CouponError && error.status === 403,
  );
});
