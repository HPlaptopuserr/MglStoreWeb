import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as createSmtpServer } from "node:net";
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
  const fixture = async (receiptChoiceRequired = false) => {
    const product = await prisma.product.create({ data: { organizationId: organization.id, name: "QR product", price: 100, stock: 3 } });
    const clientSaleId = randomUUID();
    const invoice = await prisma.qPayInvoice.create({ data: { organizationId: organization.id, registerId: register.id,
      initiatedById: user.id, amount: 100, qrText: "qr", status: "PAID", paidAt: new Date(Date.now() - 30_000),
      expiresAt: new Date(Date.now() - 60_000), webhookPayload: { provider: "SYSTEMQR", providerInvoiceId: randomUUID(),
        checkout: { clientSaleId, branchId: branch.id, shiftId: shift.id, autoFinalizeEligible: true,
          ...(receiptChoiceRequired ? { receiptChoiceRequired: true } : {}),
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
    await t.test("a paid QR sale awaiting buyer choice can be claimed explicitly but never queued for personal issuance", async () => {
      const pendingChoice = await fixture(true);
      const response = await fetch(`${base}?registerId=${register.id}`, { headers: headers() });
      const body = await response.json() as { receipts: { invoiceId: string }[] };
      assert.ok(!body.receipts.some(item => item.invoiceId === pendingChoice.invoiceId));
      const result = await claim(pendingChoice.invoiceId, pendingChoice.saleId, randomUUID());
      assert.equal(result.status, 200);
      assert.equal((await result.json()).claimed, true);
    });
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
    await t.test("three customers complete concurrently with separate orders, fiscal QR codes and receipt emails", async () => {
      const staffed = await prisma.posRegister.create({ data: {
        organizationId: organization.id, branchId: branch.id, name: "Shared table restaurant",
        mode: "RESTAURANT", activationStatus: "APPROVED", isActive: true, ebarimtEnabled: true,
      } });
      const staffedShift = await prisma.posShift.create({ data: {
        organizationId: organization.id, branchId: branch.id, registerId: staffed.id,
        cashierId: user.id, openingCash: 0, mode: "RESTAURANT",
      } });
      const table = await prisma.restaurantTable.create({ data: {
        organizationId: organization.id, branchId: branch.id, code: "SHARED", label: "Shared QR", qrToken: randomUUID(),
      } });
      const product = await prisma.product.create({ data: {
        organizationId: organization.id, name: "Shared table tea", price: 150, stock: 3,
      } });
      const invoices = await Promise.all(["No sugar", "With sugar", "Less ice"].map(note => prisma.qPayInvoice.create({ data: {
        organizationId: organization.id, registerId: staffed.id, initiatedById: user.id, amount: 100,
        qrText: "payment-qr", status: "PAID", paymentId: randomUUID(), paidAt: new Date(), expiresAt: new Date(),
        webhookPayload: {
          source: "RESTAURANT_QR_MENU", qrToken: table.qrToken, tableId: table.id, branchId: branch.id,
          organizationId: organization.id, shiftId: staffedShift.id, cashierId: user.id,
          amount: 100, note, lines: [{ productId: product.id, qty: 1, unitPrice: 100, note }],
        },
      } })));
      // Simulate customers' status polling racing the background payment worker.
      await Promise.all(invoices.flatMap(invoice => [
        processPosQrInvoiceLifecycle(invoice.id),
        fetch(`http://127.0.0.1:${address.port}/restaurant/menu/${table.qrToken}/qpay/status/${invoice.id}`),
      ]));
      await Promise.all(invoices.map(invoice => processPosQrInvoiceLifecycle(invoice.id)));
      const tickets = await prisma.restaurantTicket.findMany({ where: { tableId: table.id }, include: { items: true } });
      assert.equal(tickets.length, 3);
      assert.ok(tickets.every(ticket => ticket.status === "PAID" && ticket.posSaleId));
      assert.equal(new Set(tickets.map(ticket => ticket.posSaleId)).size, 3);
      assert.deepEqual(new Set(tickets.map(ticket => ticket.items[0]?.note)), new Set(["No sugar", "With sugar", "Less ice"]));
      assert.ok(tickets.every(ticket => ticket.items[0]?.qty === 1 && Number(ticket.items[0]?.unitPrice) === 100));
      assert.equal(await prisma.posSale.count({ where: { registerId: staffed.id, status: "COMPLETED" } }), 3);
      assert.equal(await prisma.kitchenTicket.count({ where: { restaurantTicketId: { in: tickets.map(ticket => ticket.id) } } }), 3);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock, 0);
      const response = await fetch(`http://127.0.0.1:${address.port}/restaurant/pos/tables?branchId=${branch.id}`, { headers: headers() });
      assert.equal(response.status, 200);
      const tables = await response.json() as Array<{ id: string; total: number; currentTickets: Array<{ id: string; total: number }> }>;
      const shared = tables.find(item => item.id === table.id);
      assert.equal(shared?.total, 300);
      assert.equal(shared?.currentTickets.length, 3);
      assert.deepEqual(new Set(shared.currentTickets.map(ticket => ticket.id)), new Set(tickets.map(ticket => ticket.id)));
      // Only the local SMTP sink receives these fixture receipts. No bank,
      // government fiscal endpoint or real recipient is contacted by this test.
      const messages: string[] = [];
      const smtp = createSmtpServer(socket => {
        socket.setEncoding("utf8");
        socket.write("220 local-test-sink\r\n");
        let buffer = "";
        let receiving = false;
        socket.on("data", (chunk: string) => {
          buffer += chunk;
          if (receiving) {
            if (!buffer.endsWith("\r\n.\r\n")) return;
            messages.push(buffer);
            buffer = "";
            receiving = false;
            socket.write("250 accepted\r\n");
            return;
          }
          while (buffer.includes("\r\n")) {
            const end = buffer.indexOf("\r\n");
            const command = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            if (command === "DATA") { receiving = true; socket.write("354 send\r\n"); }
            else if (command === "QUIT") socket.end("221 bye\r\n");
            else socket.write("250 ok\r\n");
          }
        });
      });
      smtp.listen(0, "127.0.0.1");
      await once(smtp, "listening");
      const smtpAddress = smtp.address();
      assert.ok(smtpAddress && typeof smtpAddress !== "string");
      const smtpEnv = {
        SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtpAddress.port), SMTP_FROM: "MGL <receipt@example.invalid>",
        SMTP_USER: "", SMTP_PASS: "", SMTP_SECURE: "false", SMTP_REQUIRE_TLS: "false", EMAIL_CAPTURE_FILE: "",
      };
      const savedEnv = Object.fromEntries(Object.keys(smtpEnv).map(key => [key, process.env[key]]));
      Object.assign(process.env, smtpEnv);
      const statusUrl = (invoiceId: string) =>
        `http://127.0.0.1:${address.port}/restaurant/menu/${table.qrToken}/qpay/status/${invoiceId}`;
      const emailUrl = (invoiceId: string) =>
        `http://127.0.0.1:${address.port}/restaurant/menu/${table.qrToken}/qpay/receipt/${invoiceId}/email`;
      const emailReceipt = (invoiceId: string, email: string) => fetch(emailUrl(invoiceId), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }),
      });
      try {
        const beforeQr = await emailReceipt(invoices[0].id, "customer-0@example.invalid");
        assert.equal(beforeQr.status, 409, "a pending fiscal receipt cannot be emailed");
        assert.equal(messages.length, 0);
        const receipts = await Promise.all(invoices.map(async invoice => {
          const current = await fetch(statusUrl(invoice.id));
          assert.equal(current.status, 200);
          const receipt = await current.json() as { ticket: { id: string }; receiptNo: string; ebarimtPending: boolean };
          assert.equal(receipt.ebarimtPending, true);
          const ticket = tickets.find(item => item.id === receipt.ticket.id);
          assert.ok(ticket?.posSaleId);
          const qrData = `TEST-FISCAL-${ticket.posSaleId}`;
          const attached = await fetch(`http://127.0.0.1:${address.port}/pos/sales/${ticket.posSaleId}/ebarimt`, {
            method: "POST", headers: headers(), body: JSON.stringify({ status: "SUCCESS", qrData, lottery: "TEST-LOTTERY" }),
          });
          assert.equal(attached.status, 200, await attached.clone().text());
          const completed = await fetch(statusUrl(invoice.id));
          const issued = await completed.json() as { receiptNo: string; ebarimtPending: boolean; ebarimt: { qrData: string } };
          assert.equal(issued.receiptNo, receipt.receiptNo);
          assert.equal(issued.ebarimtPending, false);
          assert.equal(issued.ebarimt.qrData, qrData);
          return { invoice, receiptNo: receipt.receiptNo, qrData };
        }));
        const sent = await Promise.all(receipts.map(({ invoice }, index) =>
          emailReceipt(invoice.id, `customer-${index}@example.invalid`)));
        for (const response of sent) assert.equal(response.status, 200, await response.clone().text());
        assert.equal(messages.length, 3);
        receipts.forEach(({ receiptNo, qrData }, index) => {
          const message = messages.find(item => item.includes(`To: customer-${index}@example.invalid`));
          assert.ok(message);
          assert.ok(message.includes(`From: =?UTF-8?B?${Buffer.from(`${organization.name} · MGL`).toString("base64")}?= <receipt@example.invalid>`));
          assert.ok(message.includes(receiptNo));
          assert.ok(message.includes(qrData));
          assert.match(message, /Content-ID: <ebarimt-receipt>/);
          assert.match(message, /iVBOR/);
          for (const other of receipts.filter(item => item.qrData !== qrData)) assert.ok(!message.includes(other.qrData));
        });
        await Promise.all(receipts.map(async ({ invoice }, index) => {
          assert.equal((await emailReceipt(invoice.id, `customer-${index}@example.invalid`)).status, 200);
        }));
        assert.equal(messages.length, 3, "repeat requests reuse each invoice's successful delivery");
        const wrongTable = await fetch(emailUrl(invoices[0].id).replace(String(table.qrToken), "different-table"), {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "other@example.invalid" }),
        });
        assert.equal(wrongTable.status, 404);
      } finally {
        for (const key of Object.keys(smtpEnv)) {
          if (savedEnv[key] === undefined) delete process.env[key]; else process.env[key] = savedEnv[key];
        }
        await new Promise<void>(resolve => smtp.close(() => resolve()));
      }
      // A callback after shift closure must still find the same three completed sales.
      await prisma.posShift.update({ where: { id: staffedShift.id }, data: { status: "CLOSED", closedAt: new Date() } });
      await Promise.all(invoices.map(invoice => processPosQrInvoiceLifecycle(invoice.id)));
      assert.equal(await prisma.restaurantTicket.count({ where: { tableId: table.id } }), 3);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock, 0);
    });
    await t.test("shared-table invoices ignore previous shifts, preserve callback evidence and retain failed provider references", async () => {
      const staffed = await prisma.posRegister.create({ data: {
        organizationId: organization.id, branchId: branch.id, name: "Invoice creation test",
        mode: "RESTAURANT", activationStatus: "APPROVED", isActive: true,
      } });
      const oldShift = await prisma.posShift.create({ data: {
        organizationId: organization.id, branchId: branch.id, registerId: staffed.id,
        cashierId: user.id, openingCash: 0, mode: "RESTAURANT", status: "CLOSED", closedAt: new Date(),
      } });
      const newShift = await prisma.posShift.create({ data: {
        organizationId: organization.id, branchId: branch.id, registerId: staffed.id,
        cashierId: user.id, openingCash: 0, mode: "RESTAURANT",
      } });
      const table = await prisma.restaurantTable.create({ data: {
        organizationId: organization.id, branchId: branch.id, code: "CREATE", label: "Create QR", qrToken: randomUUID(),
      } });
      const product = await prisma.product.create({ data: {
        organizationId: organization.id, name: "Invoice tea", price: 100, stock: 10,
      } });
      await prisma.restaurantTicket.create({ data: {
        organizationId: organization.id, branchId: branch.id, shiftId: oldShift.id, openedById: user.id,
        tableId: table.id, ticketNo: randomUUID(), status: "PAID",
        items: { create: { productId: product.id, productName: product.name, qty: 1, unitPrice: 100 } },
      } });
      await prisma.organization.update({ where: { id: organization.id }, data: {
        qpayEnabled: true, qpayMerchantId: `local-test-${randomUUID()}`, qpayInvoiceCode: "SYSTEMQR",
      } });
      let failProvider = false;
      const references: string[] = [];
      const provider = express();
      provider.use(express.json());
      provider.post("/login", (_req, res) => res.json({ status: "000", entity: "local-test-token" }));
      provider.post("/subMerchant/createInvoice", async (req, res) => {
        const reference = String(req.body.referenceNumber);
        references.push(reference);
        if (failProvider) return res.status(503).json({ status: "001", message: "Local provider unavailable" });
        const saved = await prisma.qPayInvoice.findUniqueOrThrow({ where: { id: reference } });
        const original = saved.webhookPayload as Prisma.JsonObject;
        await prisma.qPayInvoice.update({ where: { id: reference }, data: {
          webhookPayload: { ...original, lastWebhook: { evidence: "arrived-during-provider-request" } },
        } });
        return res.json({ status: "000", entity: {
          invoiceNumber: `provider-${reference}`, mainQr: `qr-${reference}`, deeplinkList: [],
        } });
      });
      const providerServer = createServer(provider).listen(0, "127.0.0.1");
      await once(providerServer, "listening");
      const providerAddress = providerServer.address();
      assert.ok(providerAddress && typeof providerAddress !== "string");
      const envKeys = ["SYSTEMQR_BASE_URL", "SYSTEMQR_DEEPLINK_URL", "SYSTEMQR_USERNAME", "SYSTEMQR_PASSWORD"] as const;
      const previous = envKeys.map(key => process.env[key]);
      process.env.SYSTEMQR_BASE_URL = `http://127.0.0.1:${providerAddress.port}`;
      process.env.SYSTEMQR_DEEPLINK_URL = process.env.SYSTEMQR_BASE_URL;
      process.env.SYSTEMQR_USERNAME = randomUUID();
      process.env.SYSTEMQR_PASSWORD = "local-test-password";
      const createInvoice = (note: string) => fetch(`http://127.0.0.1:${address.port}/restaurant/menu/${table.qrToken}/qpay/invoice`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note, lines: [{ productId: product.id, qty: 1, note }] }),
      });
      try {
        const responses = await Promise.all([createInvoice("Customer A"), createInvoice("Customer B")]);
        for (const response of responses) assert.equal(response.status, 201, await response.clone().text());
        const invoices = await Promise.all(responses.map(response => response.json() as Promise<{ invoiceId: string }>));
        assert.notEqual(invoices[0].invoiceId, invoices[1].invoiceId);
        for (const invoice of invoices) {
          const saved = await prisma.qPayInvoice.findUniqueOrThrow({ where: { id: invoice.invoiceId } });
          const payload = saved.webhookPayload as Prisma.JsonObject;
          assert.equal(payload.shiftId, newShift.id);
          assert.deepEqual(payload.lastWebhook, { evidence: "arrived-during-provider-request" });
          assert.equal(payload.providerInvoiceId, `provider-${saved.id}`);
        }
        failProvider = true;
        const failure = await createInvoice("Interrupted request");
        assert.equal(failure.status, 500);
        const retained = await prisma.qPayInvoice.findUniqueOrThrow({ where: { id: references[references.length - 1] } });
        assert.equal((retained.webhookPayload as Prisma.JsonObject).note, "Interrupted request");
        assert.equal(retained.organizationId, organization.id);
        assert.equal(retained.consumedAt, null);
      } finally {
        envKeys.forEach((key, index) => {
          if (previous[index] === undefined) delete process.env[key];
          else process.env[key] = previous[index];
        });
        providerServer.closeAllConnections();
        await new Promise<void>((resolve, reject) => providerServer.close(error => error ? reject(error) : resolve()));
      }
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await prisma.$disconnect();
  }
});
