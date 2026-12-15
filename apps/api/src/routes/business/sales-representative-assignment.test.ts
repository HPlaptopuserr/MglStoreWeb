import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { Capability, prisma, type Prisma } from "@mgl/database";
import router from "./sales-representative.routes";

// Exercise the actual authenticated routes while keeping the database boundary local.
test("representative lists and direct operations enforce assignments; managers retain organization access", async () => {
  let role = "STAFF";
  const listQueries: Prisma.SalesVisitLocationFindManyArgs[] = [];
  const accessQueries: Prisma.SalesVisitLocationFindFirstArgs[] = [];
  const branchQueries: Prisma.BranchFindManyArgs[] = [];
  const restore: (() => void)[] = [];
  const replace = (target: object, method: string, replacement: unknown) => {
    const original: unknown = Reflect.get(target, method);
    Reflect.set(target, method, replacement);
    restore.push(() => {
      Reflect.set(target, method, original);
    });
  };
  replace(prisma.organizationMember, "findFirst", async () => ({
    id: "rep-1",
    organizationId: "sales-org",
    role,
    capabilities: [Capability.SALES_REPRESENTATIVE],
  }));
  replace(prisma.organizationDailyActivity, "upsert", async () => ({}));
  replace(
    prisma.salesVisitLocation,
    "findMany",
    async (args: Prisma.SalesVisitLocationFindManyArgs) => {
      listQueries.push(args);
      return [];
    },
  );
  replace(
    prisma.salesVisitLocation,
    "findFirst",
    async (args: Prisma.SalesVisitLocationFindFirstArgs) => {
      accessQueries.push(args);
      return null;
    },
  );
  replace(
    prisma.branch,
    "findMany",
    async (args: Prisma.BranchFindManyArgs) => {
      branchQueries.push(args);
      return [];
    },
  );
  const app = express();
  app.use(express.json());
  app.use(router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/sales-representative`;
  const token = jwt.sign(
    {
      userId: "user-1",
      email: "rep@example.invalid",
      role: "USER",
      organizationId: "sales-org",
    },
    process.env.JWT_SECRET || "dev-secret-change-me",
  );
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
  const assigned = { some: { memberId: "rep-1" } };
  try {
    for (const path of ["locations", "vendors", "store-locations"]) {
      assert.equal((await fetch(`${base}/${path}`, { headers })).status, 200);
      assert.deepEqual(listQueries.at(-1)?.where?.assignments, assigned);
      assert.equal(listQueries.at(-1)?.where?.organizationId, "sales-org");
    }
    assert.deepEqual(branchQueries.at(-1)?.where?.organization, {
      deletedAt: null,
      status: "ACTIVE",
      type: "VENDOR",
      representedSalesLocations: {
        some: {
          organizationId: "sales-org",
          isActive: true,
          assignments: assigned,
        },
      },
    });
    for (const [path, body] of [
      ["locations/unassigned/check-in", { latitude: 47.91, longitude: 106.91 }],
      ["vendors/unassigned/orders", {}],
    ] as const) {
      assert.equal(
        (
          await fetch(`${base}/${path}`, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
          })
        ).status,
        404,
      );
      assert.deepEqual(accessQueries.at(-1)?.where?.assignments, assigned);
      assert.equal(accessQueries.at(-1)?.where?.organizationId, "sales-org");
    }
    role = "MANAGER";
    for (const path of ["locations", "vendors", "store-locations"]) {
      assert.equal((await fetch(`${base}/${path}`, { headers })).status, 200);
      assert.equal(listQueries.at(-1)?.where?.assignments, undefined);
      assert.equal(listQueries.at(-1)?.where?.organizationId, "sales-org");
      if (path === "locations") {
        assert.deepEqual(listQueries.at(-1)?.include?.visits, {
          where: { userId: "user-1" },
          orderBy: { checkedInAt: "desc" },
          take: 1,
        });
      }
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    for (const reset of restore.reverse()) reset();
  }
});
