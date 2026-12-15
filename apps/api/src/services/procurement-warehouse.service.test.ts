import assert from "node:assert/strict";
import test from "node:test";
import { prisma, type Prisma, OrgType } from "@mgl/database";
import {
  canProcureFromWarehouse,
  procurementWarehouseWhere,
} from "./procurement-warehouse.service";

test("all active organization types can procure central stock without warehouse assignments", async (t) => {
  const original = prisma.organization.findFirst;
  t.after(() => Object.assign(prisma.organization, { findFirst: original }));
  for (const type of Object.values(OrgType)) {
    Object.assign(prisma.organization, {
      findFirst: async (args: Prisma.OrganizationFindFirstArgs) => {
        assert.deepEqual(args.where, {
          id: type,
          deletedAt: null,
          status: "ACTIVE",
        });
        return { id: type, type };
      },
    });
    assert.deepEqual(await procurementWarehouseWhere(type), {
      type: "CENTRAL",
      isActive: true,
      deletedAt: null,
    });
  }
});

test("missing, inactive and deleted organizations cannot gain procurement access", async (t) => {
  const original = prisma.organization.findFirst;
  t.after(() => Object.assign(prisma.organization, { findFirst: original }));
  Object.assign(prisma.organization, { findFirst: async () => null });
  assert.deepEqual(await procurementWarehouseWhere("unavailable"), {
    id: { in: [] },
  });
});

test("catalog and order authorization use the same active central warehouse scope", async (t) => {
  const originalOrganization = prisma.organization.findFirst;
  const originalWarehouse = prisma.warehouse.findFirst;
  t.after(() => {
    Object.assign(prisma.organization, { findFirst: originalOrganization });
    Object.assign(prisma.warehouse, { findFirst: originalWarehouse });
  });
  Object.assign(prisma.organization, {
    findFirst: async () => ({ id: "customer" }),
  });
  Object.assign(prisma.warehouse, {
    findFirst: async (args: Prisma.WarehouseFindFirstArgs) => {
      assert.deepEqual(args.where, {
        AND: [
          { type: "CENTRAL", isActive: true, deletedAt: null },
          { id: "central" },
        ],
      });
      return { id: "central" };
    },
  });
  assert.equal(await canProcureFromWarehouse("customer", "central"), true);
  Object.assign(prisma.warehouse, { findFirst: async () => null });
  assert.equal(await canProcureFromWarehouse("customer", "unavailable"), false);
});
