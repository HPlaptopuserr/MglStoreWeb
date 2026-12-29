import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import salesRoutes from "./sales.routes";
import catalogRoutes from "./catalog.routes";
import voucherRoutes from "./credit-vouchers.routes";
import { JWT_SECRET } from "./_shared";

const database = new URL(process.env.DATABASE_URL || "http://disabled");
const enabled = process.env.SALE_AMOUNTS_INTEGRATION === "1" &&
  ["localhost", "127.0.0.1"].includes(database.hostname) &&
  database.pathname.startsWith("/mgl_card_recovery_test_");

test("cash, credit and tax amounts preserve sale totals and retries without contacting a provider", { skip: !enabled }, async (t) => {
  const app = express();
  app.use(express.json());
  app.use(voucherRoutes);
  app.use(salesRoutes);
  app.use(catalogRoutes);
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const key = randomUUID();
    const organization = await prisma.organization.create({ data: { name: "Amount test", slug: key, taxId: key, status: "ACTIVE" } });
    const cashier = await prisma.user.create({ data: { email: `${key}@amounts.invalid` } });
    await prisma.organizationMember.create({ data: { userId: cashier.id, organizationId: organization.id, role: "STAFF", capabilities: ["POS_CASHIER"], isPrimary: true } });
    const branch = await prisma.branch.create({ data: { organizationId: organization.id, name: "Test", address: "Test" } });
    const register = await prisma.posRegister.create({ data: { organizationId: organization.id, branchId: branch.id, name: "Test", activationStatus: "APPROVED", isActive: true } });
    const shift = await prisma.posShift.create({ data: { organizationId: organization.id, branchId: branch.id, registerId: register.id, cashierId: cashier.id, openingCash: 0 } });
    const product = await prisma.product.create({ data: { organizationId: organization.id, name: "City-tax product", price: 1111, cityTaxRate: 1, taxType: "VAT_ABLE", stock: 10 } });
    const headers = { Authorization: `Bearer ${jwt.sign({ userId: cashier.id, organizationId: organization.id }, JWT_SECRET)}`, "Content-Type": "application/json" };
    const sale = {
      organizationId: organization.id, branchId: branch.id, registerId: register.id, shiftId: shift.id,
      lines: [{ productId: product.id, qty: 1, unitPrice: 1111, discountAmount: 0 }],
    };
    const submit = (body: object) => fetch(`${base}/pos/sales`, { method: "POST", headers, body: JSON.stringify(body) });
    await t.test("overpaid cash records net revenue and recomputes change, then retries once", async () => {
      const body = { ...sale, clientSaleId: randomUUID(), paymentMethod: "CASH", paymentBreakdown: [{ method: "CASH", amount: 1111, cash: { receivedAmount: 2000, changeAmount: 0 } }] };
      const first = await submit(body);
      assert.equal(first.status, 201, await first.clone().text());
      const receipt = await first.json() as { id: string; grandTotal: number; taxTotal: number; lines: { cityTaxAmount: number; taxAmount: number }[]; paymentBreakdown: { amount: number; cash: { receivedAmount: number; changeAmount: number } }[] };
      assert.equal(receipt.grandTotal, 1111);
      assert.equal(receipt.lines[0]?.cityTaxAmount, 11);
      assert.equal(receipt.lines[0]?.taxAmount, 100);
      assert.equal(receipt.taxTotal, 100);
      assert.deepEqual(receipt.paymentBreakdown[0], { method: "CASH", amount: 1111, cash: { receivedAmount: 2000, changeAmount: 889 } });
      const attach = (payload: object) => fetch(`${base}/pos/sales/${receipt.id}/ebarimt`, {
        method: "POST", headers, body: JSON.stringify(payload),
      });
      const invalidTotal = await attach({ status: "SUCCESS", billId: "wrong", payload: { totalAmount: 1112 } });
      assert.equal(invalidTotal.status, 409);
      assert.equal((await prisma.posSale.findUniqueOrThrow({ where: { id: receipt.id } })).ebarimtStatus, null);
      const invalidPayments = await attach({ status: "SUCCESS", billId: "wrong", payload: { totalAmount: 1111, payments: [{ paidAmount: 1110 }] } });
      assert.equal(invalidPayments.status, 409);
      const attached = await attach({ status: "SUCCESS", billId: "fiscal-test", payload: { totalAmount: 1111, totalVAT: 100, totalCityTax: 11, payments: [{ paidAmount: 1111 }] } });
      assert.equal(attached.status, 200, await attached.clone().text());
      const lateFailure = await attach({ status: "FAILED", error: "late network failure" });
      assert.equal(lateFailure.status, 200);
      const saved = await prisma.posSale.findUniqueOrThrow({ where: { id: receipt.id } });
      assert.equal(saved.ebarimtStatus, "SUCCESS");
      assert.equal(saved.ebarimtBillId, "fiscal-test");
      const retry = await submit(body);
      assert.equal(retry.status, 200);
      const retried = await retry.json() as { id: string; ebarimt: { status: string; billId: string; totalVAT: number; totalCityTax: number } };
      assert.equal(retried.id, receipt.id);
      assert.equal(retried.ebarimt.status, "SUCCESS");
      assert.equal(retried.ebarimt.billId, "fiscal-test");
      assert.equal(retried.ebarimt.totalVAT, 100);
      assert.equal(retried.ebarimt.totalCityTax, 11);
      const differentBill = await attach({ status: "SUCCESS", billId: "different-fiscal-bill", payload: { totalAmount: 1111 } });
      assert.equal(differentBill.status, 409);
      assert.equal((await differentBill.json() as { code: string }).code, "FISCAL_IDENTITY_MISMATCH");
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock, 9);
    });
    await t.test("multiple weighted half-cent lines and unit discounts preserve checkout, DB and fiscal totals", async () => {
      const first = await prisma.product.create({ data: { organizationId: organization.id, name: "Fractional first", unit: "kg", price: 1.5, taxType: "VAT_ABLE", stock: 1000 } });
      const second = await prisma.product.create({ data: { organizationId: organization.id, name: "Fractional second", unit: "kg", price: 1.5, taxType: "VAT_ABLE", stock: 1000 } });
      for (const discountAmount of [0, 0.5]) {
        const total = discountAmount ? 0.02 : 0.04;
        const body = { ...sale, clientSaleId: randomUUID(), paymentMethod: "CASH", paymentBreakdown: [{ method: "CASH", amount: total }], lines: [first, second].map(item => ({ productId: item.id, qty: 0.01, unitPrice: 1.5, discountAmount })) };
        const response = await submit(body);
        assert.equal(response.status, 201, await response.clone().text());
        const receipt = await response.json() as { id: string; grandTotal: number; subTotal: number; discountTotal: number; lines: { lineTotal: number }[] };
        assert.equal(receipt.grandTotal, total);
        assert.equal(receipt.subTotal, 0.04);
        assert.equal(receipt.discountTotal, discountAmount ? 0.02 : 0);
        const stored = await prisma.posSale.findUniqueOrThrow({ where: { id: receipt.id }, include: { lines: true } });
        assert.equal(stored.lines.reduce((sum, line) => sum + Math.round(Number(line.lineTotal) * 100), 0), Math.round(Number(stored.grandTotal) * 100));
        const attached = await fetch(`${base}/pos/sales/${receipt.id}/ebarimt`, { method: "POST", headers, body: JSON.stringify({ status: "SUCCESS", billId: randomUUID(), payload: { totalAmount: total, totalVAT: 0, totalCityTax: 0, payments: [{ paidAmount: total }] } }) });
        assert.equal(attached.status, 200, await attached.text());
      }
    });
    const borrowerPhone = `99${(BigInt(`0x${key.replace(/-/g, "").slice(0, 12)}`) % 1000000n).toString().padStart(6, "0")}`;
    const borrower = await prisma.user.create({ data: { email: `${key}@borrower.invalid`, profile: { create: { fullName: "Registered borrower", phoneNumber: borrowerPhone } } } });
    const credit = { targetType: "CUSTOMER", borrowerUserId: borrower.id, borrowerId: "spoofed-borrower", borrowerName: "Spoofed name", borrowerPhone, monthlyInterestRate: 0.012, termMonths: 1, totalDue: 1111 };
    await t.test("unregistered and inactive borrowers cannot create debt or reduce stock", async () => {
      const before = (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock;
      const submitCredit = (details: object) => submit({ ...sale, clientSaleId: randomUUID(), paymentMethod: "CREDIT", paymentBreakdown: [{ method: "CREDIT", amount: 1111, credit: details }] });
      const missing = await submitCredit({ ...credit, borrowerUserId: undefined });
      assert.equal(missing.status, 400, await missing.text());
      await prisma.user.update({ where: { id: borrower.id }, data: { isActive: false } });
      const inactive = await submitCredit(credit);
      assert.equal(inactive.status, 409, await inactive.text());
      await prisma.user.update({ where: { id: borrower.id }, data: { isActive: true } });
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock, before);
      assert.equal(await prisma.posCreditSale.count({ where: { borrowerUserId: borrower.id } }), 0);
    });
    await t.test("cash and credit split records only the principal as debt and preserves gross sale", async () => {
      const response = await submit({ ...sale, clientSaleId: randomUUID(), paymentMethod: "MIXED", paymentBreakdown: [{ method: "CASH", amount: 111, cash: { receivedAmount: 111 } }, { method: "CREDIT", amount: 1000, credit }] });
      assert.equal(response.status, 201, await response.clone().text());
      const receipt = await response.json() as { id: string; grandTotal: number; credit: { borrowerUserId: string; borrowerName: string }; paymentBreakdown: Array<{ credit?: { borrowerName: string } }> };
      assert.equal(receipt.credit.borrowerUserId, borrower.id);
      assert.equal(receipt.paymentBreakdown[1]?.credit?.borrowerName, "Registered borrower");
      assert.equal(receipt.grandTotal, 1111);
      const debt = await prisma.posCreditSale.findUniqueOrThrow({ where: { saleId: receipt.id } });
      assert.equal(Number(debt.principalAmount), 1000);
      assert.equal(Number(debt.totalDue), 1000);
      assert.equal(debt.borrowerId, `user:${borrower.id}`);
      assert.equal(debt.borrowerUserId, borrower.id);
      assert.equal(debt.borrowerName, "Registered borrower");
      assert.equal(debt.borrowerPhone, borrowerPhone);
    });
    await t.test("a scanned voucher only counts completed credit principal, once per sale", async () => {
      const code = "MGL" + randomBytes(12).toString("hex").toUpperCase();
      const voucher = await prisma.posCreditVoucher.create({
        data: {
          codeHash: createHash("sha256").update(code).digest("hex"),
          organizationId: organization.id, borrowerUserId: borrower.id, amount: 150000,
        },
      });
      const giftProduct = await prisma.product.create({
        data: { organizationId: organization.id, name: "Gift purchase", price: 90000, stock: 5 },
      });
      const lookup = (path: "status" | "lookup", authenticated = false) =>
        fetch(`${base}/pos/credit-vouchers/${path}`, {
          method: "POST",
          headers: authenticated ? headers : { "Content-Type": "application/json" },
          body: JSON.stringify({ code, registerId: register.id }),
        });
      const status = async () => (await lookup("status")).json();
      assert.deepEqual(await status(), { store: organization.name, amount: 150000, remaining: 150000 });
      assert.equal((await lookup("lookup")).status, 401);
      const checked = await lookup("lookup", true);
      assert.equal(checked.status, 200);
      assert.deepEqual((await checked.json()).borrower, {
        id: borrower.id, phoneNumber: borrowerPhone, fullName: "Registered borrower",
      });
      const purchase = (amount: number) => ({
        ...sale, clientSaleId: randomUUID(), paymentMethod: amount === 90000 ? "CREDIT" : "MIXED",
        lines: [{ productId: giftProduct.id, qty: 1, unitPrice: 90000, discountAmount: 0 }],
        paymentBreakdown: [
          { method: "CREDIT", amount, credit: { ...credit, totalDue: amount, voucherCode: code } },
          ...(amount < 90000 ? [{ method: "CASH", amount: 90000 - amount }] : []),
        ],
      });
      const first = purchase(90000);
      const mismatched = { ...first, paymentBreakdown: [{ method: "CREDIT", amount: 90000,
        credit: { ...credit, voucherCode: code, targetType: "COMPANY", totalDue: 90000 } }] };
      assert.equal((await submit(mismatched)).status, 409);
      const paid = await submit(first);
      assert.equal(paid.status, 201, await paid.clone().text());
      const receipt = await paid.json();
      assert.equal(receipt.voucher.remaining, 60000);
      assert.equal(JSON.stringify(receipt).includes(code), false);
      assert.equal((await submit(first)).status, 200);
      await prisma.posCreditSale.update({ where: { saleId: receipt.id }, data: { status: "PAID", paidAmount: 90000 } });
      assert.equal((await status()).remaining, 60000);
      assert.equal((await submit(purchase(90000))).status, 409);
      const attempts = await Promise.all([submit(purchase(60000)), submit(purchase(60000))]);
      assert.deepEqual(attempts.map((response) => response.status).sort(), [201, 409]);
      assert.equal((await status()).remaining, 0);
      assert.equal((await lookup("lookup", true)).status, 200);
      const exhausted = await submit(purchase(60000));
      assert.equal(exhausted.status, 409);
      assert.equal((await exhausted.json()).message, "Дууссан байна");
      const saved = await prisma.posCreditSale.findMany({ where: { voucherId: voucher.id } });
      assert.equal(saved.length, 2);
      assert.ok(saved.every((row) => row.borrowerUserId === borrower.id && row.borrowerPhone === borrowerPhone));
      assert.equal(saved.reduce((sum, row) => sum + Number(row.principalAmount), 0), 150000);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: giftProduct.id } })).stock, 3);
      const cancel = (id: string) => fetch(`${base}/pos/sales/${id}/void`, {
        method: "POST", headers, body: JSON.stringify({ reason: "Test void" }),
      });
      assert.equal((await cancel(receipt.id)).status, 409);
      const unpaid = saved.find((row) => row.status === "OPEN")!;
      assert.equal((await cancel(unpaid.saleId)).status, 200);
      assert.equal((await status()).remaining, 60000);
      assert.equal((await prisma.posCreditSale.findUniqueOrThrow({ where: { id: unpaid.id } })).status, "CANCELLED");
    });
    await t.test("multiple borrowers and mismatched totals fail before reducing stock", async () => {
      const before = (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock;
      const multiple = await submit({ ...sale, clientSaleId: randomUUID(), paymentMethod: "CREDIT", paymentBreakdown: [{ method: "CREDIT", amount: 500, credit }, { method: "CREDIT", amount: 611, credit: { ...credit, borrowerId: "another" } }] });
      assert.equal(multiple.status, 400, await multiple.text());
      const mismatched = await submit({ ...sale, clientSaleId: randomUUID(), paymentMethod: "CASH", paymentBreakdown: [{ method: "CASH", amount: 1110 }] });
      assert.equal(mismatched.status, 400, await mismatched.text());
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock, before);
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await prisma.$disconnect();
  }
});
