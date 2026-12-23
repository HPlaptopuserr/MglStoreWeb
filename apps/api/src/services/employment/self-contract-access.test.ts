import assert from "node:assert/strict";
import { test } from "node:test";
import type { Request } from "express";
import type { OrgRole, Prisma } from "@mgl/database";
import { contractScope } from "./access";
import { WorkforceError } from "../workforce/access";

function database(role: OrgRole): Prisma.TransactionClient {
  return {
    organizationMember: {
      findFirst: async () => ({ userId: "employee", role }),
    },
  } as unknown as Prisma.TransactionClient;
}
function request(
  employeeId = "employee",
  organizationId = "active-company",
): Request {
  return {
    params: { employeeId, organizationId },
    user: {
      userId: "employee",
      organizationId: "active-company",
      role: "USER",
      email: "",
    },
  } as unknown as Request;
}
for (const role of ["STAFF", "VIEWER"] as const) {
  test(`${role} reads own offered or signed contracts without exposing employer drafts`, async () => {
    const scope = await contractScope(request(), database(role));
    assert.equal(scope.self, true);
    assert.equal(scope.manage, false);
    assert.deepEqual(scope.where, {
      organizationId: "active-company",
      employeeUserId: "employee",
      employerSignedAt: { not: null },
    });
  });
  test(`${role} cannot navigate into another employee's contracts`, async () => {
    await assert.rejects(
      contractScope(request("other"), database(role)),
      (error: unknown) =>
        error instanceof WorkforceError && error.status === 403,
    );
  });
}
test("self-contract navigation cannot cross the active organization", async () => {
  await assert.rejects(
    contractScope(request("employee", "other-company"), database("STAFF")),
    (error: unknown) => error instanceof WorkforceError && error.status === 403,
  );
});
