import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import {
  applyRetailEmployeeQuote,
  MGL_001_ORGANIZATION_ID,
  NOMAD_MONGOL_ORGANIZATION_ID,
  type CartLine,
  type RetailEmployeeQuote,
} from "@mgl/types";
import { reserveCardCheckout } from "../../../services/pos-card-checkout";
import { JWT_SECRET, SELF_SERVICE_SHIFT_NOTE } from "./_shared";
import customerRoutes from "./cafe-regular-customers.routes";
import restaurantRoutes from "./restaurant.routes";
import salesRoutes from "./sales.routes";

const database = new URL(process.env.DATABASE_URL || "http://disabled");
const enabled =
  ["localhost", "127.0.0.1"].includes(database.hostname) &&
  database.pathname.startsWith("/mgl_employee_pricing_test");

type Ticket = { id: string; employeePriceQuoteId?: string };
type Receipt = {
  receiptNo: string;
  grandTotal: number;
  discountTotal: number;
  lines: { unitPrice: number }[];
};

test(
  "employee pricing across restaurant, self-service and retail checkouts",
  { skip: !enabled },
  async (t) => {
    const app = express();
    app.use(express.json(), customerRoutes, restaurantRoutes, salesRoutes);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await prisma.$disconnect();
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const org = await prisma.organization.upsert({
      where: { id: NOMAD_MONGOL_ORGANIZATION_ID },
      update: {},
      create: {
        id: NOMAD_MONGOL_ORGANIZATION_ID,
        name: "Employee pricing test",
        slug: crypto.randomUUID(),
        taxId: crypto.randomUUID(),
        status: "ACTIVE",
      },
    });
    const user = await prisma.user.create({
      data: { email: `${crypto.randomUUID()}@example.invalid` },
    });
    await prisma.organizationMember.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        role: "OWNER",
        isPrimary: true,
      },
    });
    const branch = await prisma.branch.create({
      data: { organizationId: org.id, name: "Test", address: "Test" },
    });
    const modeKey = `self-service-mode-${org.id}`;
    await prisma.siteSetting.upsert({
      where: { key: modeKey },
      update: { value: "RESTAURANT" },
      create: { key: modeKey, value: "RESTAURANT" },
    });
    const phone = String(90_000_000 + Math.floor(Math.random() * 9_999_999));
    const employee = await prisma.cafeRegularCustomer.create({
      data: {
        organizationId: org.id,
        profileType: "EMPLOYEE",
        name: "Employee",
        phone,
        normalizedPhone: phone,
        employeeAtCost: true,
      },
    });
    const product = await prisma.product.create({
      data: {
        organizationId: org.id,
        name: "Test meal",
        price: 1000,
        costPrice: 650.25,
        isRestaurantMenuItem: true,
        isTakeawayAvailable: true,
        takeawayPackagingFee: 50,
      },
    });
    const bearer = jwt.sign(
      { userId: user.id, organizationId: org.id },
      JWT_SECRET,
    );
    async function post<T>(
      path: string,
      body: object,
      expected = 200,
      token = bearer,
      method: "POST" | "PATCH" = "POST",
    ): Promise<T> {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      assert.equal(response.status, expected, JSON.stringify(result));
      return result as T;
    }
    const lookup = (status = 200) =>
      post<{ customer: { employeePrices: Record<string, number> } }>(
        "/pos/cafe-regular-customers/lookup",
        {
          organizationId: org.id,
          phone: employee.phone,
          productIds: [product.id],
        },
        status,
      );
    const base = { branchId: branch.id, organizationId: org.id };
    for (const [mode, percent] of [
      ["RESTAURANT", null],
      ["SELF_SERVICE", null],
      ["RESTAURANT", 10],
      ["SELF_SERVICE", 20],
    ] as const) {
      await t.test(
        `${mode} ${percent === null ? "at cost" : percent + "%"}`,
        async () => {
          const kiosk = mode === "SELF_SERVICE";
          const cost = kiosk ? 1200.35 : 650.25;
          const unitPrice = percent === null ? cost : 1000;
          const unitDiscount =
            percent === null ? 0 : (unitPrice * percent) / 100;
          const selection = (price: number) => ({
            customerId: employee.id,
            discountPercent: percent,
            unitPrices: { [product.id]: price },
          });
          await post(
            `/pos/cafe-regular-customers/${employee.id}`,
            { employeeAtCost: percent === null, discountPercent: percent },
            200,
            bearer,
            "PATCH",
          );
          await prisma.product.update({
            where: { id: product.id },
            data: { price: 1000, costPrice: percent === null ? cost : null },
          });
          assert.equal(
            (await lookup()).customer.employeePrices[product.id],
            unitPrice,
          );
          const register = await prisma.posRegister.create({
            data: {
              ...base,
              name: `${mode}-${percent ?? "cost"}`,
              mode,
              isActive: true,
              activationStatus: "APPROVED",
            },
          });
          const shift = await prisma.posShift.create({
            data: {
              ...base,
              registerId: kiosk ? null : register.id,
              mode,
              cashierId: user.id,
              openingCash: 0,
              note: kiosk ? SELF_SERVICE_SHIFT_NOTE : null,
            },
          });
          const table = kiosk
            ? null
            : await prisma.restaurantTable.create({
                data: { ...base, code: crypto.randomUUID(), label: "A" },
              });
          const ticketBody = {
            ...base,
            shiftId: shift.id,
            tableId: table?.id,
            source: kiosk ? "SELF_SERVICE" : undefined,
            orderMode: kiosk ? "TO_GO" : "DINE_IN",
            lines: [{ productId: product.id, qty: 2, discountPercent: 40 }],
          };
          await post(
            "/restaurant/pos/tickets",
            { ...ticketBody, employeePricing: selection(unitPrice + 1) },
            409,
          );
          const ticket = await post<Ticket>("/restaurant/pos/tickets", {
            ...ticketBody,
            employeePricing: selection(unitPrice),
          });
          assert.ok(ticket.employeePriceQuoteId);
          const packagingFee = kiosk ? 100 : 0;
          const total =
            Math.round((2 * (unitPrice - unitDiscount) + packagingFee) * 100) /
            100;
          const sale = {
            ...base,
            registerId: register.id,
            shiftId: shift.id,
            source: ticketBody.source,
            restaurantTicketId: ticket.id,
            employeePriceQuoteId: ticket.employeePriceQuoteId,
            clientSaleId: crypto.randomUUID(),
            paymentBreakdown: [{ method: "CASH", amount: total }],
            packagingFee,
            lines: [
              {
                productId: product.id,
                qty: 2,
                unitPrice: 1000,
                discountAmount: 400,
              },
            ],
          };
          await prisma.product.update({
            where: { id: product.id },
            data: { price: 1500, costPrice: cost + 30 },
          });
          await post(
            `/pos/cafe-regular-customers/${employee.id}`,
            { employeeAtCost: false, discountPercent: 5 },
            200,
            bearer,
            "PATCH",
          );
          await post(
            "/pos/sales",
            { ...sale, restaurantTicketId: crypto.randomUUID() },
            409,
          );
          await post(
            "/pos/sales",
            { ...sale, lines: [{ ...sale.lines[0], qty: 1 }] },
            409,
          );
          const receipt = await post<Receipt>("/pos/sales", sale, 201);
          assert.equal(receipt.grandTotal, total);
          assert.equal(receipt.discountTotal, 2 * unitDiscount);
          assert.ok(receipt.lines.some((line) => line.unitPrice === unitPrice));
          const paid = await prisma.restaurantTicket.findUniqueOrThrow({
            where: { id: ticket.id },
            include: { items: true, posSale: true },
          });
          assert.equal(paid.posSale?.cafeRegularCustomerId, employee.id);
          assert.equal(
            Number(paid.items[0].unitPrice),
            unitPrice - unitDiscount,
          );
          assert.equal(paid.items[0].discountPercent, 0);
          assert.equal(
            (await post<Receipt>("/pos/sales", sale)).receiptNo,
            receipt.receiptNo,
          );
        },
      );
    }
    await t.test("missing cost, explicit zero and cafe profile", async () => {
      await post(
        `/pos/cafe-regular-customers/${employee.id}`,
        { employeeAtCost: true },
        200,
        bearer,
        "PATCH",
      );
      await prisma.siteSetting.upsert({
        where: { key: `self-service-enabled-${org.id}` },
        update: { value: "true" },
        create: { key: `self-service-enabled-${org.id}`, value: "true" },
      });
      await prisma.product.update({
        where: { id: product.id },
        data: { costPrice: null },
      });
      await lookup(409);
      await prisma.product.update({
        where: { id: product.id },
        data: { costPrice: 0 },
      });
      assert.equal((await lookup()).customer.employeePrices[product.id], 0);
      await prisma.siteSetting.update({
        where: { key: modeKey },
        data: { value: "CAFE" },
      });
      await prisma.cafeRegularCustomer.create({
        data: {
          organizationId: org.id,
          profileType: "REGULAR_CUSTOMER",
          name: "Cafe",
          phone: employee.phone,
          normalizedPhone: employee.phone,
          discountPercent: 10,
        },
      });
      assert.equal((await lookup()).customer.employeePrices, undefined);
    });

    await t.test(
      "retail quotes, tender checks, discounts and receipt retries",
      async () => {
        const organizationId = MGL_001_ORGANIZATION_ID;
        await prisma.organization.upsert({
          where: { id: organizationId },
          update: {},
          create: {
            id: organizationId,
            name: "Test retail",
            slug: crypto.randomUUID(),
            taxId: crypto.randomUUID(),
            status: "ACTIVE",
          },
        });
        await prisma.organizationMember.create({
          data: { organizationId, userId: user.id, role: "OWNER" },
        });
        const token = jwt.sign({ userId: user.id, organizationId }, JWT_SECRET);
        const retailBranch = await prisma.branch.create({
          data: { organizationId, name: "Retail", address: "Test" },
        });
        const retailBase = { organizationId, branchId: retailBranch.id };
        const register = await prisma.posRegister.create({
          data: {
            ...retailBase,
            name: "Retail",
            mode: "RETAIL",
            isActive: true,
            activationStatus: "APPROVED",
          },
        });
        const shift = await prisma.posShift.create({
          data: {
            ...retailBase,
            registerId: register.id,
            cashierId: user.id,
            openingCash: 0,
            mode: "RETAIL",
          },
        });
        const scope = {
          ...retailBase,
          registerId: register.id,
          shiftId: shift.id,
        };
        const item = await prisma.product.create({
          data: {
            organizationId,
            name: "Retail item",
            price: 1000,
            costPrice: 650.25,
            stock: 20,
          },
        });
        const cart: CartLine[] = [
          {
            productId: item.id,
            name: item.name,
            qty: 2,
            stockQty: 20,
            priceType: "UNIT",
            unitPrice: 1000,
            baseUnitPrice: 1000,
            discountAmount: 50,
            taxRate: 0,
          },
        ];
        const customer = await post<{ id: string; employeeAtCost: boolean }>(
          "/pos/cafe-regular-customers",
          { organizationId, name: "Retail staff", phone },
          201,
          token,
        );
        assert.equal(customer.employeeAtCost, true);
        const update = (values: object, status = 200) =>
          post(
            `/pos/cafe-regular-customers/${customer.id}`,
            values,
            status,
            token,
            "PATCH",
          );
        await update({ employeeAtCost: false, discountPercent: 101 }, 400);
        await update({ employeeAtCost: false, discountPercent: -1 }, 400);
        const request = {
          ...scope,
          phone,
          lines: [{ productId: item.id, qty: 2 }],
        };
        const quotePath = "/pos/employee-price-quotes";
        await post(quotePath, request, 403);
        await post(
          quotePath,
          { ...request, shiftId: crypto.randomUUID() },
          403,
          token,
        );
        for (const percent of [null, 10, 20, 12.5, 100]) {
          await update(
            percent === null
              ? { employeeAtCost: true }
              : { employeeAtCost: false, discountPercent: percent },
          );
          await prisma.product.update({
            where: { id: item.id },
            data: { price: 1000, costPrice: percent === null ? 650.25 : null },
          });
          const quote = await post<RetailEmployeeQuote>(
            quotePath,
            request,
            201,
            token,
          );
          assert.equal(quote.discountPercent, percent);
          const priced = applyRetailEmployeeQuote(cart, quote);
          assert.deepEqual(applyRetailEmployeeQuote(priced, null), cart);
          const sale = {
            ...scope,
            clientSaleId: quote.id,
            lines: priced.map(
              ({ productId, qty, unitPrice, priceType, discountAmount }) => ({
                productId,
                qty,
                unitPrice,
                priceType,
                discountAmount,
              }),
            ),
          };
          const discount = 2 * (percent ?? 0) * 10;
          const amount = percent === null ? 1300.5 : 2000 - discount;
          await prisma.product.update({
            where: { id: item.id },
            data: { price: 2400, costPrice: 800 },
          });
          await update({ discountPercent: 7 });
          if (amount > 0) {
            await prisma.$transaction((tx) =>
              reserveCardCheckout(tx, {
                ...scope,
                cashierId: user.id,
                amount,
                checkout: sale,
                reserveStock: false,
              }),
            );
            await assert.rejects(
              prisma.$transaction((tx) =>
                reserveCardCheckout(tx, {
                  ...scope,
                  cashierId: user.id,
                  amount,
                  checkout: {
                    ...sale,
                    lines: [
                      { ...sale.lines[0], unitPrice: 1, discountAmount: 0 },
                    ],
                  },
                }),
              ),
            );
          }
          const tender = {
            organizationId,
            registerId: register.id,
            initiatedById: user.id,
            amount,
          };
          let payment: {
            method: string;
            amount: number;
            attemptId?: string;
            invoiceId?: string;
          } = { method: "CASH", amount };
          if (percent === 10) {
            const attempt = await prisma.cardPaymentAttempt.create({
              data: {
                ...tender,
                status: "APPROVED",
                terminalId: "test",
                providerPayload: { provider: "MINU_AGENT", checkout: sale },
              },
            });
            payment = { method: "CARD", amount, attemptId: attempt.id };
          }
          if (percent === 20) {
            const invoice = await prisma.qPayInvoice.create({
              data: {
                ...tender,
                status: "PAID",
                qrText: "test",
                expiresAt: new Date(),
                paidAt: new Date(),
                webhookPayload: { provider: "QPAY", checkout: sale },
              },
            });
            payment = { method: "QPAY", amount, invoiceId: invoice.id };
          }
          const checkout = { ...sale, paymentBreakdown: [payment] };
          const receipt = await post<Receipt>(
            "/pos/sales",
            checkout,
            201,
            token,
          );
          assert.equal(receipt.grandTotal, amount);
          assert.equal(receipt.discountTotal, discount);
          assert.equal(
            (await post<Receipt>("/pos/sales", checkout, 200, token)).receiptNo,
            receipt.receiptNo,
          );
        }
        await update({ employeeAtCost: true });
        await prisma.product.update({
          where: { id: item.id },
          data: { costPrice: null },
        });
        await post(quotePath, request, 409, token);
        await update({ isActive: false });
        await post(quotePath, request, 404, token);
      },
    );

    await t.test(
      "existing percentage profiles in other organizations retain their own checkout",
      async () => {
        const other = await prisma.organization.create({
          data: {
            name: "Other restaurant",
            slug: crypto.randomUUID(),
            taxId: crypto.randomUUID(),
            status: "ACTIVE",
          },
        });
        await prisma.organizationMember.create({
          data: { organizationId: other.id, userId: user.id, role: "OWNER" },
        });
        const token = jwt.sign(
          { userId: user.id, organizationId: other.id },
          JWT_SECRET,
        );
        await prisma.siteSetting.create({
          data: { key: `self-service-enabled-${other.id}`, value: "true" },
        });
        const profile = {
          organizationId: other.id,
          phone,
          name: "Legacy employee",
          discountPercent: 15,
        };
        await post(
          "/pos/cafe-regular-customers",
          { ...profile, employeeAtCost: true },
          400,
          token,
        );
        await post("/pos/cafe-regular-customers", profile, 201, token);
        const { customer } = await post<{
          customer: { discountPercent: number; employeePrices?: unknown };
        }>(
          "/pos/cafe-regular-customers/lookup",
          { organizationId: other.id, phone, productIds: [product.id] },
          200,
          token,
        );
        assert.equal(customer.discountPercent, 15);
        assert.equal(customer.employeePrices, undefined);
        await post(
          "/pos/employee-price-quotes",
          {
            organizationId: other.id,
            phone,
            registerId: "test",
            shiftId: "test",
            lines: [],
          },
          403,
          token,
        );
      },
    );
  },
);
