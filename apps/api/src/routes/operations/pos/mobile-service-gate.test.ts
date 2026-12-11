import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import { isMobilePosRecoveryPath, requirePosUser, JWT_SECRET } from "./_shared";

const restores: (() => void)[] = [];
function stub(target: object, key: string, value: unknown): void {
  const prior: unknown = Reflect.get(target, key);
  Reflect.set(target, key, value);
  restores.push(() => {
    Reflect.set(target, key, prior);
  });
}
afterEach(() => {
  while (restores.length) restores.pop()?.();
});
test("mobile recovery whitelist never includes new charges, invoices or cash sales", () => {
  for (const [method, path] of [
    ["POST", "/pos/shifts/close"],
    ["GET", "/pos/payments/card/status/a"],
    ["POST", "/pos/payments/card/recovery/a/verify"],
    ["POST", "/pos/payments/qpay/cancel"],
    ["POST", "/pos/payments/card/client-bridge-result"],
  ])
    assert.equal(isMobilePosRecoveryPath(method, path), true);
  for (const [method, path] of [
    ["POST", "/pos/payments/card/authorize"],
    ["POST", "/pos/payments/qpay/invoice"],
    ["POST", "/pos/sales"],
    ["POST", "/pos/shifts/open"],
  ])
    assert.equal(isMobilePosRecoveryPath(method, path), false);
});
test("mobile API off blocks new work but permits authorized recovery and verified paid checkout completion", async () => {
  stub(prisma.user, "findUnique", async () => ({
    id: "owner",
    role: "USER",
    isActive: true,
    deletedAt: null,
  }));
  stub(prisma.organizationMember, "findFirst", async () => ({
    organizationId: "org-a",
    role: "OWNER",
    capabilities: [],
  }));
  stub(prisma.organization, "findUnique", async () => ({
    id: "org-a",
    deletedAt: null,
    status: "ACTIVE",
    businessPosEnabled: false,
  }));
  stub(prisma.posRegister, "findUnique", async () => ({
    id: "register-a",
    organizationId: "org-a",
    deletedAt: null,
  }));
  stub(prisma.siteSetting, "findUnique", async () => ({ value: "false" }));
  stub(
    prisma.qPayInvoice,
    "findFirst",
    async ({ where }: { where: { id: string } }) =>
      where.id === "paid" ? { id: "paid" } : null,
  );
  const app = express();
  app.use(express.json());
  const router = express.Router();
  router.use(async (req, res) => {
    const actor = await requirePosUser(req, res);
    if (actor) res.json({ allowed: true });
  });
  app.use("/api/mobile", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/mobile`;
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${jwt.sign({ userId: "owner", organizationId: "org-a" }, JWT_SECRET)}`,
  };
  try {
    const request = (path: string, body: unknown) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    assert.equal(
      (
        await request("/pos/payments/qpay/invoice", {
          registerId: "register-a",
        })
      ).status,
      403,
    );
    assert.equal(
      (await request("/pos/shifts/close", { registerId: "register-a" })).status,
      200,
    );
    assert.equal(
      (
        await request("/pos/sales", {
          registerId: "register-a",
          paymentBreakdown: [{ method: "QPAY", invoiceId: "paid" }],
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await request("/pos/sales", {
          registerId: "register-a",
          paymentBreakdown: [{ method: "QPAY", invoiceId: "unpaid" }],
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await request("/pos/sales", {
          registerId: "register-a",
          paymentBreakdown: [{ method: "CASH" }],
        })
      ).status,
      403,
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
