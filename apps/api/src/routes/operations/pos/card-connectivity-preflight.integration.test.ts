import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { test } from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import cardRoutes from "./card-payments.routes";
import { JWT_SECRET } from "./_shared";

const database = new URL(process.env.DATABASE_URL || "http://disabled");
const enabled = process.env.CARD_CONNECTIVITY_INTEGRATION === "1" &&
  ["localhost", "127.0.0.1"].includes(database.hostname) &&
  database.pathname.startsWith("/mgl_card_recovery_test_");
async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}
async function close(server: Server) {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

test("card connectivity is checked before a new bank request while accepted requests remain recoverable", { skip: !enabled }, async (t) => {
  let loginUnavailable = false;
  let loginHangs = false;
  let loseInvoiceResponse = false;
  let loginCalls = 0;
  let invoiceCalls = 0;
  const declinedInvoices = new Set<string>();
  const provider = express();
  provider.use(express.json());
  provider.use((req, res) => {
    if (req.path === "/agent/login") {
      loginCalls += 1;
      if (loginHangs) return;
      return loginUnavailable
        ? res.status(503).json({ message: "Test provider unavailable" })
        : res.json({ status: "000", entity: "local-test-token" });
    }
    if (req.path === "/agent/invoice") {
      invoiceCalls += 1;
      if (loseInvoiceResponse) return req.socket.destroy();
      return res.json({ status: "000", message: "Successful" });
    }
    if (req.path === "/agent/checkTxn") {
      const declined = declinedInvoices.has(String(req.body.invoice));
      return res.json({ status: "000", entity: {
        invoice: req.body.invoice, status: declined ? "DECLINED" : "10", error: declined ? "DECLINED" : "true", rrn: null,
      } });
    }
    return res.status(500).json({ message: "Unexpected provider operation" });
  });
  const providerServer = createServer(provider);
  const previousUrl = process.env.MINU_AGENT_BASE_URL;
  process.env.MINU_AGENT_BASE_URL = await listen(providerServer);
  const app = express();
  app.use(express.json(), cardRoutes);
  const server = createServer(app);
  const base = await listen(server);
  try {
    const key = randomUUID();
    const organization = await prisma.organization.create({ data: {
      name: "Connectivity test", slug: key, taxId: key, status: "ACTIVE", minuAgentEnabled: true,
      minuAgentUsername: `connectivity-${key}`, minuAgentPassword: "local-test-password", minuAgentBranchId: "1",
    } });
    const user = await prisma.user.create({ data: { email: `${key}@connectivity.invalid` } });
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: "STAFF", capabilities: ["POS_CASHIER"], isPrimary: true } });
    const branch = await prisma.branch.create({ data: { organizationId: organization.id, name: "Test", address: "Test" } });
    const register = await prisma.posRegister.create({ data: {
      organizationId: organization.id, branchId: branch.id, name: "Test Minu", isActive: true,
      activationStatus: "APPROVED", cardEnabled: true, cardProviderType: "MINU_AGENT", cardTerminalId: `T-${key}`,
    } });
    const shift = await prisma.posShift.create({ data: { organizationId: organization.id, branchId: branch.id, registerId: register.id, cashierId: user.id, openingCash: 0 } });
    const product = await prisma.product.create({ data: { organizationId: organization.id, name: "Test basket", price: 25100, stock: 1 } });
    const headers = { Authorization: `Bearer ${jwt.sign({ userId: user.id, organizationId: organization.id }, JWT_SECRET)}`, "Content-Type": "application/json" };
    const body = (attemptId: string, clientSaleId: string) => ({
      attemptId, organizationId: organization.id, registerId: register.id, amount: 25100,
      checkout: { clientSaleId, branchId: branch.id, shiftId: shift.id, lines: [{ productId: product.id, qty: 1, unitPrice: 25100, discountAmount: 0, priceType: "UNIT" }] },
    });
    const authorize = (payload: object) => fetch(`${base}/pos/payments/card/authorize-v2`, { method: "POST", headers, body: JSON.stringify(payload) });
    const attemptA = randomUUID();
    const original = body(attemptA, randomUUID());
    const created = await authorize(original);
    assert.equal(created.status, 201, await created.clone().text());
    // Wait for the asynchronous provider dispatch to finish before testing replay.
    for (let count = 0; count < 150 && invoiceCalls === 0; count += 1) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(invoiceCalls, 1);
    await t.test("an existing pending request replays without contacting an unavailable provider", async () => {
      loginUnavailable = true;
      const calls = loginCalls;
      const replay = await authorize(original);
      assert.equal(replay.status, 200, await replay.clone().text());
      const result = await replay.json() as { attemptId: string; status: string };
      assert.equal(result.attemptId, attemptA);
      assert.equal(result.status, "PENDING");
      assert.equal(loginCalls, calls);
      assert.equal(invoiceCalls, 1);
      assert.equal(await prisma.cardPaymentAttempt.count({ where: { id: attemptA } }), 1);
      loginUnavailable = false;
    });
    const record = await prisma.cardPaymentAttempt.findUniqueOrThrow({ where: { id: attemptA } });
    assert.ok(object(record.providerPayload) && typeof record.providerPayload.invoice === "string");
    declinedInvoices.add(record.providerPayload.invoice);
    const declined = await fetch(`${base}/pos/payments/card/status/${attemptA}`, { headers });
    assert.equal((await declined.json() as { status: string }).status, "DECLINED");
    assert.equal(await prisma.posCardStockReservation.count({ where: { organizationId: organization.id } }), 0);
    await t.test("warm cached authentication never bypasses a fresh failed connectivity check", async () => {
      loginUnavailable = true;
      const beforeLogin = loginCalls;
      const attemptB = randomUUID();
      const failed = await authorize(body(attemptB, randomUUID()));
      assert.equal(failed.status, 502, await failed.clone().text());
      const error = await failed.json() as { code: string; message: string };
      assert.equal(error.code, "CARD_PAYMENT_NOT_STARTED");
      assert.match(error.message, /Төлбөр эхлээгүй/);
      assert.ok(loginCalls > beforeLogin, "a new request must prove connectivity even with a warm token");
      assert.equal(await prisma.cardPaymentAttempt.count({ where: { id: attemptB } }), 0);
      assert.equal(await prisma.posCardStockReservation.count({ where: { organizationId: organization.id } }), 0);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock, 1);
      assert.equal(invoiceCalls, 1);
    });
    await t.test("an unresponsive login times out before creating any payment evidence", async () => {
      loginUnavailable = false;
      loginHangs = true;
      const attemptId = randomUUID();
      const startedAt = Date.now();
      try {
        const response = await fetch(`${base}/pos/payments/card/authorize-v2`, {
          method: "POST", headers, body: JSON.stringify(body(attemptId, randomUUID())), signal: AbortSignal.timeout(12_000),
        });
        assert.equal(response.status, 502, await response.clone().text());
        assert.equal((await response.json() as { code: string }).code, "CARD_PAYMENT_NOT_STARTED");
        assert.ok(Date.now() - startedAt < 12_000, "preflight must finish within its own bounded deadline");
        assert.equal(await prisma.cardPaymentAttempt.count({ where: { id: attemptId } }), 0);
        assert.equal(await prisma.posCardStockReservation.count({ where: { organizationId: organization.id } }), 0);
        assert.equal(invoiceCalls, 1);
      } finally { loginHangs = false; }
    });
    await t.test("a lost response after invoice dispatch remains pending and never becomes not-started", async () => {
      loginUnavailable = false;
      loseInvoiceResponse = true;
      const attemptC = randomUUID();
      const request = body(attemptC, randomUUID());
      const accepted = await authorize(request);
      assert.equal(accepted.status, 201, await accepted.clone().text());
      let stored = await prisma.cardPaymentAttempt.findUniqueOrThrow({ where: { id: attemptC } });
      for (let count = 0; count < 150 && !(object(stored.providerPayload) && stored.providerPayload.error); count += 1) {
        await new Promise(resolve => setTimeout(resolve, 20));
        stored = await prisma.cardPaymentAttempt.findUniqueOrThrow({ where: { id: attemptC } });
      }
      assert.ok(object(stored.providerPayload) && stored.providerPayload.error, "the lost provider response must remain recorded as unknown evidence");
      assert.equal(stored.status, "PENDING");
      assert.equal(stored.consumedAt, null);
      assert.equal(stored.saleReference, null);
      assert.equal(await prisma.posCardStockReservation.count({ where: { organizationId: organization.id } }), 1);
      assert.equal(invoiceCalls, 2);
      loginUnavailable = true;
      const replay = await authorize(request);
      assert.equal(replay.status, 200, await replay.clone().text());
      assert.equal((await replay.json() as { status: string }).status, "PENDING");
      assert.equal(invoiceCalls, 2);
    });
  } finally {
    if (previousUrl === undefined) delete process.env.MINU_AGENT_BASE_URL;
    else process.env.MINU_AGENT_BASE_URL = previousUrl;
    await close(server);
    await close(providerServer);
    await prisma.$disconnect();
  }
});
