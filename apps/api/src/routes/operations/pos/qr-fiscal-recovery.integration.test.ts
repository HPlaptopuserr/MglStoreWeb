import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma, type Prisma } from "@mgl/database";
import router from "./qr-fiscal-recovery.routes";
import restaurantRoutes from "./restaurant.routes";
import catalogRoutes from "./catalog.routes";
import salesRoutes from "./sales.routes";
import { JWT_SECRET } from "./_shared";
import { processPosQrInvoiceLifecycle } from "../../../services/pos-qpay-lifecycle";

const database = new URL(process.env.DATABASE_URL || "http://disabled");
const enabled = process.env.QR_LIFECYCLE_INTEGRATION === "1" &&
  ["localhost", "127.0.0.1"].includes(database.hostname) &&
  database.pathname.startsWith("/mgl_card_recovery_test_");

test("pending QR fiscal receipts are organization-scoped and dispatch claims cannot expire into duplicate tax receipts", { skip: !enabled }, async t => {
  const token = randomUUID();
  const organization = await prisma.organization.create({ data: { name: "Fiscal claim test", slug: token, taxId: token, status: "ACTIVE" } });
  const foreignOrg = await prisma.organization.create({ data: { name: "Foreign claim test", slug: `${token}-other`, taxId: `${token}-other`, status: "ACTIVE" } });
  const user = await prisma.user.create({ data: { email: `${token}@example.invalid` } });
  const colleague = await prisma.user.create({ data: { email: `${token}-colleague@example.invalid` } });
  const foreignUser = await prisma.user.create({ data: { email: `${token}-foreign@example.invalid` } });
  for (const [userId, organizationId] of [[user.id, organization.id], [colleague.id, organization.id], [foreignUser.id, foreignOrg.id]]) {
    await prisma.organizationMember.create({ data: { organizationId, userId, role: "STAFF", capabilities: ["POS_CASHIER"], isPrimary: true } });
  }
  const branch = await prisma.branch.create({ data: { organizationId: organization.id, name: "Test", address: "Test" } });
  const register = await prisma.posRegister.create({ data: { organizationId: organization.id, branchId: branch.id, name: "Test",
    activationStatus: "APPROVED", isActive: true, ebarimtEnabled: true } });
  const shift = await prisma.posShift.create({ data: { organizationId: organization.id, branchId: branch.id, registerId: register.id,
    cashierId: user.id, openingCash: 0 } });
  const fixture = async () => {
    const product = await prisma.product.create({ data: { organizationId: organization.id, name: "QR product", price: 100, stock: 3 } });
    const clientSaleId = randomUUID();
    const invoice = await prisma.qPayInvoice.create({ data: { organizationId: organization.id, registerId: register.id,
      initiatedById: user.id, amount: 100, qrText: "qr", status: "PAID", paidAt: new Date(Date.now() - 30_000),
      expiresAt: new Date(Date.now() - 60_000), webhookPayload: { provider: "SYSTEMQR", providerInvoiceId: randomUUID(),
        checkout: { clientSaleId, branchId: branch.id, shiftId: shift.id, autoFinalizeEligible: true,
          lines: [{ productId: product.id, qty: 1, unitPrice: 100, discountAmount: 0 }] } } } });
    await processPosQrInvoiceLifecycle(invoice.id);
    const saved = await prisma.qPayInvoice.findUniqueOrThrow({ where: { id: invoice.id } });
    const completed = (saved.webhookPayload as Prisma.JsonObject).completedSale as Prisma.JsonObject;
    assert.equal(typeof completed.saleId, "string");
    return { invoiceId: invoice.id, saleId: String(completed.saleId), clientSaleId };
  };
  const first = await fixture(); const second = await fixture();
  const app = express(); app.use(express.json(), router, restaurantRoutes, catalogRoutes, salesRoutes);
  const server = createServer(app); server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/pos/payments/qpay/pending-receipts`;
  const headers = (userId = user.id, organizationId = organization.id) => ({ "Content-Type": "application/json",
    Authorization: `Bearer ${jwt.sign({ userId, organizationId }, JWT_SECRET)}` });
  const claim = (invoiceId: string, saleId: string, requestId: string, userId = user.id, organizationId = organization.id) =>
    fetch(`${base}/${invoiceId}/claim`, { method: "POST", headers: headers(userId, organizationId), body: JSON.stringify({ saleId, requestId }) });
  try {
    await t.test("anonymous and foreign-organization callers cannot list or claim fiscal work", async () => {
      assert.equal((await fetch(`${base}?registerId=${register.id}`)).status, 401);
      assert.equal((await fetch(`${base}?registerId=${register.id}`, { headers: headers(foreignUser.id, foreignOrg.id) })).status, 403);
      assert.equal((await claim(first.invoiceId, first.saleId, randomUUID(), foreignUser.id, foreignOrg.id)).status, 403);
      const response = await fetch(`${base}?registerId=${register.id}`, { headers: headers() });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      const body = await response.json() as { receipts: { invoiceId: string; receipt: { id: string } }[] };
      assert.deepEqual(new Set(body.receipts.map(item => item.invoiceId)), new Set([first.invoiceId, second.invoiceId]));
      assert.equal(body.receipts.find(item => item.invoiceId === first.invoiceId)?.receipt.id, first.saleId);
    });
    await t.test("a different sale cannot borrow another invoice's dispatch claim", async () => {
      assert.equal((await claim(first.invoiceId, second.saleId, randomUUID())).status, 409);
    });
    let winningRequest = "";
    let winningClaim = "";
    await t.test("simultaneous windows with distinct request IDs produce exactly one durable claim", async () => {
      const requestIds = [randomUUID(), randomUUID()];
      const results = await Promise.all(requestIds.map(id => claim(first.invoiceId, first.saleId, id)));
      assert.deepEqual(results.map(response => response.status).sort(), [200, 409]);
      const index = results.findIndex(response => response.status === 200);
      winningRequest = requestIds[index]!;
      const body = await results[index]!.json() as { claimId: string; claimed: boolean };
      assert.equal(body.claimed, true);
      winningClaim = body.claimId;
      assert.equal(await prisma.auditLog.count({ where: { AND: [
        { meta: { path: ["event"], equals: "POS_FISCAL_DISPATCH_CLAIM" } },
        { meta: { path: ["saleId"], equals: first.saleId } },
      ] } }), 1);
    });
    await t.test("only the original actor with the same request can resume a saved local result", async () => {
      const same = await claim(first.invoiceId, first.saleId, winningRequest);
      assert.equal(same.status, 200);
      assert.equal((await same.json() as { claimId: string }).claimId, winningClaim);
      assert.equal((await claim(first.invoiceId, first.saleId, winningRequest, colleague.id)).status, 409);
    });
    await t.test("uncertain dispatch claims do not expire into an automatic second fiscal dispatch", async () => {
      await prisma.auditLog.update({ where: { id: winningClaim }, data: { createdAt: new Date("2020-01-01T00:00:00Z") } });
      assert.equal((await claim(first.invoiceId, first.saleId, randomUUID())).status, 409);
      assert.equal((await claim(first.invoiceId, first.saleId, winningRequest)).status, 200);
    });
    await t.test("successful fiscal attachment suppresses the queue and returns the original receipt", async () => {
      await prisma.posSale.update({ where: { id: first.saleId }, data: { ebarimtStatus: "SUCCESS" } });
      const response = await claim(first.invoiceId, first.saleId, randomUUID());
      assert.equal(response.status, 200);
      const body = await response.json() as { alreadyIssued: boolean; receipt: { id: string } };
      assert.equal(body.alreadyIssued, true);
      assert.equal(body.receipt.id, first.saleId);
      const list = await (await fetch(`${base}?registerId=${register.id}`, { headers: headers() })).json() as { receipts: { invoiceId: string }[] };
      assert.ok(!list.receipts.some(receipt => receipt.invoiceId === first.invoiceId));
      assert.ok(list.receipts.some(receipt => receipt.invoiceId === second.invoiceId));
    });
    await t.test("voided and refunded sales never re-enter fiscal dispatch", async () => {
      for (const status of ["VOIDED", "REFUNDED"] as const) {
        await prisma.posSale.update({ where: { id: second.saleId }, data: { status } });
        const list = await (await fetch(`${base}?registerId=${register.id}`, { headers: headers() })).json() as { receipts: { invoiceId: string }[] };
        assert.ok(!list.receipts.some(receipt => receipt.invoiceId === second.invoiceId));
        assert.equal((await claim(second.invoiceId, second.saleId, randomUUID())).status, 409);
      }
      assert.equal(await prisma.auditLog.count({ where: { AND: [
        { meta: { path: ["event"], equals: "POS_FISCAL_DISPATCH_CLAIM" } },
        { meta: { path: ["saleId"], equals: second.saleId } },
      ] } }), 0);
    });
    await t.test("paid QR menu order appears once in sales history and exposes its issued fiscal QR", async () => {
      const staffed = await prisma.posRegister.create({ data: {
        organizationId: organization.id, branchId: branch.id, name: "Restaurant",
        mode: "RESTAURANT", activationStatus: "APPROVED", isActive: true, ebarimtEnabled: true,
      } });
      const staffedShift = await prisma.posShift.create({ data: {
        organizationId: organization.id, branchId: branch.id, registerId: staffed.id,
        cashierId: user.id, openingCash: 0, mode: "RESTAURANT",
      } });
      const table = await prisma.restaurantTable.create({ data: {
        organizationId: organization.id, branchId: branch.id, code: "QR", label: "QR", qrToken: randomUUID(),
      } });
      const product = await prisma.product.create({ data: {
        organizationId: organization.id, name: "QR menu item", price: 150, stock: 3,
      } });
      const openTicket = await prisma.restaurantTicket.create({ data: {
        organizationId: organization.id, branchId: branch.id, shiftId: staffedShift.id, openedById: user.id,
        tableId: table.id, ticketNo: randomUUID(),
        items: { create: { productId: product.id, productName: product.name, qty: 1, unitPrice: 150 } },
      } });
      const makeInvoice = (amount: number) => prisma.qPayInvoice.create({ data: {
        organizationId: organization.id, registerId: staffed.id, initiatedById: user.id, amount,
        qrText: "payment-qr", status: "PAID", paymentId: randomUUID(), paidAt: new Date(), expiresAt: new Date(),
        webhookPayload: {
          source: "RESTAURANT_QR_MENU", qrToken: table.qrToken, tableId: table.id, branchId: branch.id,
          organizationId: organization.id, shiftId: staffedShift.id, cashierId: user.id,
          amount, lines: [{ productId: product.id, qty: 1, unitPrice: 100 }],
        },
      } });
      const invalid = await makeInvoice(99);
      await assert.rejects(processPosQrInvoiceLifecycle(invalid.id));
      assert.equal((await prisma.qPayInvoice.findUniqueOrThrow({ where: { id: invalid.id } })).consumedAt, null);
      assert.equal(await prisma.restaurantTicket.count({ where: { tableId: table.id } }), 1);

      const invoice = await makeInvoice(100);
      const url = `http://127.0.0.1:${address.port}`;
      const statusUrl = `${url}/restaurant/menu/${table.qrToken}/qpay/status/${invoice.id}`;
      const [statusResponse] = await Promise.all([fetch(statusUrl), processPosQrInvoiceLifecycle(invoice.id)]);
      assert.equal(statusResponse.status, 200, await statusResponse.clone().text());
      const status = await statusResponse.json() as { receiptNo: string; ebarimtPending: boolean; ticket: { id: string } };
      assert.equal(status.ebarimtPending, true);
      assert.ok(status.receiptNo);
      assert.notEqual(status.ticket.id, openTicket.id);
      assert.equal((await prisma.restaurantTicket.findUniqueOrThrow({ where: { id: openTicket.id } })).status, "OPEN");
      assert.equal(await prisma.kitchenTicket.count({ where: { restaurantTicketId: status.ticket.id } }), 1);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock, 2);
      const openTableResponse = await fetch(`${url}/restaurant/pos/tables?branchId=${branch.id}`, { headers: headers() });
      assert.equal(openTableResponse.status, 200);
      const tables = await openTableResponse.json() as { id: string; currentTicket: { id: string } }[];
      assert.equal(tables.find(item => item.id === table.id)?.currentTicket.id, openTicket.id);
      const history = await fetch(`${url}/pos/sales/history?organizationId=${organization.id}&branchId=${branch.id}`, { headers: headers() });
      assert.equal(history.status, 200);
      const payload = await history.json() as { sales: { id: string; receiptNo: string; grandTotal: number }[] };
      const sales = payload.sales.filter(sale => sale.receiptNo === status.receiptNo);
      assert.equal(sales.length, 1);
      assert.equal(sales[0]?.grandTotal, 100);
      const pending = await fetch(`${base}?registerId=${staffed.id}&source=RESTAURANT_QR_MENU`, { headers: headers() });
      assert.equal(pending.status, 200);
      const queue = await pending.json() as { receipts: { invoiceId: string }[] };
      assert.deepEqual(queue.receipts.map(item => item.invoiceId), [invoice.id]);
      assert.equal((await fetch(statusUrl.replace(String(table.qrToken), "another-table"))).status, 404);
      const attach = await fetch(`${url}/pos/sales/${sales[0]?.id}/ebarimt`, {
        method: "POST", headers: headers(), body: JSON.stringify({
          status: "SUCCESS", qrData: "real-issued-qr-test-fixture", lottery: "TEST-LOTTERY",
        }),
      });
      assert.equal(attach.status, 200);
      const receiptResponse = await fetch(statusUrl);
      assert.equal(receiptResponse.headers.get("Cache-Control"), "no-store");
      const receipt = await receiptResponse.json() as { receiptNo: string; ebarimtPending: boolean; ebarimt: unknown };
      assert.equal(receipt.receiptNo, status.receiptNo);
      assert.equal(receipt.ebarimtPending, false);
      assert.deepEqual(receipt.ebarimt, { qrData: "real-issued-qr-test-fixture", lottery: "TEST-LOTTERY" });
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await prisma.$disconnect();
  }
});
