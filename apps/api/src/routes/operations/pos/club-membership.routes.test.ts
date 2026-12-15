import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import router from "./club-membership.routes";
import siteSettingsRouter from "../../system/site-settings.routes";
import salesRouter from "./sales.routes";
import { JWT_SECRET } from "./_shared";

let server: Server, base: string;
const restores: Array<() => void> = [];
function stub(target: object, key: string, replacement: unknown) {
  const previous: unknown = Reflect.get(target, key);
  Reflect.set(target, key, replacement);
  restores.push(() => {
    Reflect.set(target, key, previous);
  });
}
const headers = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${jwt.sign({ userId: "admin" }, JWT_SECRET)}`,
};
const membership = {
  phone: "99112233",
  name: "Member",
  tier: "TIER_2",
  expiresAt: "2099-01-01T00:00:00Z",
};
const post = (path: string, body: unknown) =>
  fetch(`${base}/admin/mgl-club/pos/${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
before(async () => {
  const app = express();
  app.use(express.json(), router, salesRouter, siteSettingsRouter);
  server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});
afterEach(() => {
  while (restores.length) restores.pop()?.();
});
beforeEach(() => {
  stub(prisma.organization, "findUnique", async () => ({ id: "store", status: "ACTIVE", deletedAt: null }));
  stub(prisma.user, "findUnique", async () => ({
    id: "admin",
    role: "ADMIN",
    isActive: true,
    deletedAt: null,
  }));
  stub(prisma.organizationMember, "findFirst", async () => null);
  stub(
    prisma,
    "$transaction",
    async (operation: (tx: typeof prisma) => Promise<unknown>) =>
      operation(prisma),
  );
  stub(prisma.siteSetting, "findUnique", async () => null);
});

test("anonymous and non-admin callers cannot grant membership", async () => {
  assert.equal(
    (
      await fetch(`${base}/admin/mgl-club/pos/memberships`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(membership),
      })
    ).status,
    401,
  );
  stub(prisma.user, "findUnique", async () => ({
    id: "admin",
    role: "USER",
    isActive: true,
    deletedAt: null,
  }));
  assert.equal((await post("memberships", membership)).status, 403);
});
test("arbitrary tiers and expired grants are rejected before writes", async () => {
  stub(prisma.siteSetting, "upsert", async () => {
    throw new Error("Must not write invalid grants");
  });
  for (const body of [
    { ...membership, tier: "BAD" },
    { ...membership, expiresAt: "2020-01-01" },
    { ...membership, phone: "123" },
  ])
    assert.equal((await post("memberships", body)).status, 400);
});
test("manual grants are normalized and audited with administrator provenance", async () => {
  let stored = false,
    audited = false;
  stub(
    prisma.siteSetting,
    "upsert",
    async ({ create }: { create: { key: string; value: string } }) => {
      assert.equal(create.key, "mgl-club-pos-membership:99112233");
      const value = JSON.parse(create.value) as Record<string, unknown>;
      assert.equal(value.grantedBy, "admin");
      assert.equal(value.tier, "GOLD");
      stored = true;
      return create;
    },
  );
  stub(prisma.auditLog, "create", async () => {
    audited = true;
    return {};
  });
  assert.equal(
    (
      await post("memberships", {
        ...membership,
        tier: "GOLD",
        phone: "+976 99112233",
      })
    ).status,
    200,
  );
  assert.equal(stored && audited, true);
});
test("unrelated stores cannot be activated and a confirmed target is audited", async () => {
  stub(prisma.organization, "findFirst", async () => null);
  assert.equal(
    (await post("stores", { organizationId: "unrelated", enabled: true }))
      .status,
    403,
  );
  stub(
    prisma.organization,
    "findFirst",
    async ({ where }: { where: { id: string; OR: unknown[] } }) => {
      assert.equal(where.id, "target");
      assert.equal(where.OR.length, 3);
      return { id: "target" };
    },
  );
  stub(
    prisma.siteSetting,
    "upsert",
    async ({ create }: { create: { key: string; value: string } }) => {
      assert.equal(create.key, "mgl-club-pos-enabled-target");
      assert.equal(create.value, "true");
      return create;
    },
  );
  stub(prisma.auditLog, "create", async () => ({}));
  assert.equal(
    (await post("stores", { organizationId: "target", enabled: true })).status,
    200,
  );
});
test("disabled stores reject phone lookup and never expose membership", async () => {
  stub(prisma.formResponse, "findMany", async () => {
    throw new Error("Must not query members for a disabled store");
  });
  const response = await fetch(
    `${base}/pos/club-membership?organizationId=store&phone=99112233`,
    { headers },
  );
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});

test("generic site settings neither expose private club grants nor accept writes to them", async () => {
  stub(prisma.siteSetting, "findMany", async () => [
    {
      key: "mgl-club-pos-membership:99112233",
      value: JSON.stringify(membership),
    },
    { key: "mgl-club-pos-enabled-store", value: "true" },
    { key: "public-example", value: "visible" },
  ]);
  const response = await fetch(`${base}/site-settings`);
  assert.equal(response.status, 200);
  const data = (await response.json()) as Record<string, unknown>;
  assert.equal(data["public-example"], "visible");
  assert.equal(
    Object.keys(data).some((key) => key.startsWith("mgl-club-pos-")),
    false,
  );
  const write = await fetch(
    `${base}/site-settings/mgl-club-pos-membership:99112233`,
    { method: "PUT", headers, body: JSON.stringify({ value: "forged" }) },
  );
  assert.equal(write.status, 403);
});

test("sales reject disabled stores and expired memberships before taking stock or recording payment", async () => {
  stub(prisma.posSaleIdempotency, "findFirst", async () => null);
  const body = {
    organizationId: "store",
    branchId: "branch",
    clientSaleId: "sale",
    clubMembershipPhone: "99112233",
    paymentMethod: "CASH",
    lines: [
      { productId: "p", qty: 1, unitPrice: 100000, discountAmount: 25000 },
    ],
  };
  const sale = () =>
    fetch(`${base}/pos/sales`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  assert.equal((await sale()).status, 403);
  stub(
    prisma.siteSetting,
    "findUnique",
    async ({ where }: { where: { key: string } }) =>
      where.key.startsWith("mgl-club-pos-enabled-") ? { value: "true" } : null,
  );
  stub(prisma.formResponse, "findMany", async () => []);
  assert.equal((await sale()).status, 409);
});

test("discount history is restricted to full administrators and validates filters", async () => {
  const url = `${base}/admin/mgl-club/pos/discounts`;
  assert.equal((await fetch(url)).status, 401);
  stub(prisma.user, "findUnique", async () => ({
    id: "admin",
    role: "USER",
    isActive: true,
    deletedAt: null,
  }));
  assert.equal((await fetch(url, { headers })).status, 403);
  stub(prisma.user, "findUnique", async () => ({
    id: "admin",
    role: "ADMIN",
    isActive: true,
    deletedAt: null,
  }));
  assert.equal((await fetch(`${url}?phone=123`, { headers })).status, 400);
  assert.equal((await fetch(`${url}?cursor=invalid`, { headers })).status, 400);
});
