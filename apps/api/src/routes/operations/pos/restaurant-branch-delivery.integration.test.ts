import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma, type Prisma } from "@mgl/database";
import { JWT_SECRET } from "./_shared";
import restaurantRoutes from "./restaurant.routes";
import qpayRoutes from "./qpay.routes";

const database = new URL(process.env.DATABASE_URL || "http://disabled");
const enabled =
  process.env.QR_LIFECYCLE_INTEGRATION === "1" &&
  ["localhost", "127.0.0.1"].includes(database.hostname) &&
  database.pathname.startsWith("/mgl_card_recovery_test_");

async function listen(app: express.Express) {
  const server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

test(
  "a branch QR charges and delivers a single fiscal order without any table",
  { skip: !enabled },
  async (t) => {
    const seed = randomUUID();
    const merchantCode = "delivery-" + seed;
    const organization = await prisma.organization.create({
      data: {
        name: "Туршилтын зоог",
        slug: seed,
        taxId: seed,
        qpayEnabled: true,
        qpayMerchantId: merchantCode,
        qpayInvoiceCode: "SYSTEMQR",
      },
    });
    const config = { organizationId: organization.id };
    const cashier = await prisma.user.create({
      data: { email: `${seed}@example.invalid` },
    });
    await prisma.organizationMember.create({
      data: {
        ...config,
        userId: cashier.id,
        role: "STAFF",
        capabilities: ["POS_CASHIER"],
        isPrimary: true,
      },
    });
    const branch = await prisma.branch.create({
      data: { ...config, name: "Төв", address: "Туршилт" },
    });
    const secondBranch = await prisma.branch.create({
      data: { ...config, name: "Хоёр", address: "Туршилт" },
    });
    const scope = { ...config, branchId: branch.id };
    const headers = {
      authorization: `Bearer ${jwt.sign({ userId: cashier.id, organizationId: organization.id }, JWT_SECRET)}`,
    };
    const bank = express();
    bank.use(express.json());
    const requests = new Map<
      string,
      { amount: number; merchantCode: string; webhook?: string }
    >();
    let paid = false;
    bank.post("/login", (_req, res) =>
      res.json({ status: "000", entity: "local-token" }),
    );
    bank.post("/subMerchant/createInvoice", (req, res) => {
      const request = req.body as {
        referenceNumber: string;
        amount: number;
        merchantCode: string;
        webhook?: string;
      };
      const invoiceNumber = `provider-${request.referenceNumber}`;
      requests.set(invoiceNumber, request);
      res.json({
        status: "000",
        entity: { invoiceNumber, mainQr: "local-qr", deeplinkList: [] },
      });
    });
    bank.post("/subMerchant/checkInvoice", (req, res) => {
      const { invoiceNumber } = req.body as { invoiceNumber: string };
      const record = requests.get(invoiceNumber);
      assert.ok(record);
      res.json({
        status: "000",
        entity: {
          invoiceNumber,
          amount: record.amount,
          merchantCode: record.merchantCode,
          status: paid ? "000" : null,
        },
      });
    });
    const provider = await listen(bank);
    t.after(provider.close);
    const env = {
      SYSTEMQR_BASE_URL: provider.origin,
      SYSTEMQR_DEEPLINK_URL: provider.origin,
      SYSTEMQR_USERNAME: seed,
      SYSTEMQR_PASSWORD: "local-only",
      QPAY_BASE_URL: provider.origin,
      QPAY_QUICKQR_BASE_URL: provider.origin,
      QPAY_CLIENT_ID: "",
      QPAY_CLIENT_SECRET: "",
      API_PUBLIC_URL: "https://restaurant.example.test",
    };
    const original = Object.fromEntries(
      Object.keys(env).map((key) => [key, process.env[key]]),
    );
    Object.assign(process.env, env);
    t.after(() => {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
    const app = express();
    app.use(express.json(), restaurantRoutes, qpayRoutes);
    const api = await listen(app);
    t.after(api.close);
    async function request(
      path: string,
      options: RequestInit = {},
      status = 200,
    ) {
      const res = await fetch(api.origin + path, options);
      assert.equal(res.status, status, await res.clone().text());
      return res;
    }
    const post = (body: unknown): RequestInit => ({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const issue = (id: string) => `/restaurant/pos/branches/${id}/delivery-qr`;
    const scopedAuth = { headers, method: "POST" };
    await request(issue(branch.id), { method: "POST" }, 401);
    const issued = await Promise.all(
      Array.from(
        { length: 4 },
        async () =>
          (await request(issue(branch.id), scopedAuth)).json() as Promise<{
            qrToken: string;
            branchId: string;
            menuPath: string;
            organizationName: string;
            branchName: string;
          }>,
      ),
    );
    assert.equal(new Set(issued.map((result) => result.qrToken)).size, 1);
    assert.equal(issued[0].branchId, branch.id);
    assert.equal(issued[0].organizationName, organization.name);
    assert.equal(issued[0].branchName, branch.name);
    assert.equal(issued[0].menuPath, `/menu/${issued[0].qrToken}`);
    const otherToken = (
      (await (await request(issue(secondBranch.id), scopedAuth)).json()) as {
        qrToken: string;
      }
    ).qrToken;
    assert.notEqual(otherToken, issued[0].qrToken);
    assert.equal(await prisma.restaurantTable.count({ where: scope }), 0);

    const foreignOrg = await prisma.organization.create({
      data: { name: "Өөр газар", slug: randomUUID(), taxId: randomUUID() },
    });
    const foreignBranch = await prisma.branch.create({
      data: {
        organizationId: foreignOrg.id,
        name: "Гадуур",
        address: "Туршилт",
      },
    });
    await request(issue(foreignBranch.id), scopedAuth, 403);
    await request(
      "/restaurant/pos/delivery-orders?branchId=" + foreignBranch.id,
      { headers },
      403,
    );

    const menu = `/restaurant/menu/${issued[0].qrToken}`;
    type Menu = {
      menuKind: string;
      table: unknown;
      orderingAvailable: boolean;
    };
    const closed = (await (await request(menu)).json()) as Menu;
    assert.equal(closed.menuKind, "DELIVERY");
    assert.equal(closed.table, null);
    assert.equal(closed.orderingAvailable, false);
    const shiftBase = {
      ...scope,
      cashierId: cashier.id,
      openingCash: 0,
      mode: "RESTAURANT" as const,
    };
    const good = await prisma.posRegister.create({
      data: {
        ...scope,
        name: "Хамтарсан касс",
        mode: "SELF_SERVICE",
        activationStatus: "APPROVED",
        isActive: true,
      },
    });
    const invalid = await prisma.posRegister.create({
      data: {
        ...scope,
        name: "Хаалттай касс",
        mode: "RESTAURANT",
        isActive: false,
      },
    });
    await prisma.posShift.create({
      data: { ...shiftBase, registerId: invalid.id },
    });
    assert.equal(
      ((await (await request(menu)).json()) as Menu).orderingAvailable,
      false,
    );
    const originalShift = await prisma.posShift.create({
      data: {
        ...shiftBase,
        registerId: good.id,
        openedAt: new Date(Date.now() - 10_000),
      },
    });
    assert.equal(
      ((await (await request(menu)).json()) as Menu).orderingAvailable,
      true,
    );

    const meal = await prisma.product.create({
      data: {
        ...config,
        isRestaurantMenuItem: true,
        name: "Анхны хоол",
        kitchenStation: "HOT_KITCHEN",
        price: 90.12,
      },
    });
    const tea = await prisma.product.create({
      data: {
        ...config,
        isRestaurantMenuItem: true,
        name: "Цай",
        kitchenStation: "BAR",
        price: 10.18,
      },
    });
    const lines = [meal, tea].map((product) => ({
      productId: product.id,
      qty: 1,
    }));
    const address = "Туршилтын гудамж 14, 2 тоот";
    const phone = "99112233";
    for (const invalid of [
      { deliveryAddress: " ", deliveryPhone: phone },
      { deliveryAddress: "a".repeat(501), deliveryPhone: phone },
      { orderMode: "DINE_IN", deliveryAddress: address, deliveryPhone: phone },
      { deliveryAddress: address },
      { deliveryAddress: address, deliveryPhone: " " },
      { deliveryAddress: address, deliveryPhone: "9911223" },
      { deliveryAddress: address, deliveryPhone: "991122334" },
      { deliveryAddress: address, deliveryPhone: "Бат 99112233" },
      { deliveryAddress: address, deliveryPhone: 99112233 },
    ]) {
      await request(`${menu}/qpay/invoice`, post({ ...invalid, lines }), 400);
    }
    await request(menu + "/orders", post({ lines }), 404);
    assert.equal(requests.size, 0);
    const invoice = (await (
      await request(
        `${menu}/qpay/invoice`,
        post({
          deliveryAddress: ` ${address} `,
          deliveryPhone: "+976 9911-2233",
          lines,
        }),
        201,
      )
    ).json()) as {
      invoiceId: string;
      providerInvoiceId: string;
      orderMode: string;
      amount: number;
    };
    assert.equal(invoice.orderMode, "DELIVERY");
    assert.equal(invoice.amount, 100.3);
    assert.equal(JSON.stringify(invoice).includes(phone), false);
    assert.equal(JSON.stringify([...requests.values()]).includes(phone), false);
    assert.equal(
      JSON.stringify([...requests.values()]).includes(address),
      false,
    );
    const frozen = await prisma.qPayInvoice.findUniqueOrThrow({
      where: { id: invoice.invoiceId },
    });
    assert.equal(frozen.registerId, good.id);
    assert.equal(
      (frozen.webhookPayload as Prisma.JsonObject).deliveryPhone,
      phone,
    );
    assert.equal(
      (frozen.webhookPayload as Prisma.JsonObject).shiftId,
      originalShift.id,
    );

    // Staff open another register and edit the menu while the customer's bank is processing.
    const next = await prisma.posRegister.create({
      data: {
        ...scope,
        name: "Дараагийн касс",
        mode: "RESTAURANT",
        activationStatus: "APPROVED",
        isActive: true,
      },
    });
    await prisma.posShift.create({
      data: { ...shiftBase, registerId: next.id },
    });
    await prisma.posShift.update({
      where: { id: originalShift.id },
      data: { status: "CLOSED", closedAt: new Date() },
    });
    await prisma.product.update({
      where: { id: meal.id },
      data: {
        price: 300,
        name: "Дараагийн хоол",
        kitchenStation: "BAR",
        isActive: false,
      },
    });
    const callback = `/pos/qpay/cb?invoiceId=${invoice.invoiceId}`;
    const statusUrl = menu + "/qpay/status/" + invoice.invoiceId;
    await request(statusUrl.replace(issued[0].qrToken, otherToken), {}, 404);
    assert.equal(
      ((await (await request(callback, post({}))).json()) as { paid: boolean })
        .paid,
      false,
    );
    assert.equal(await prisma.restaurantTicket.count({ where: scope }), 0);
    paid = true;
    await Promise.all([request(callback, post({})), request(callback)]);
    const ticket = await prisma.restaurantTicket.findFirstOrThrow({
      where: scope,
      include: { posSale: true, items: true, kitchenTickets: true },
    });
    assert.equal(ticket.shiftId, originalShift.id);
    assert.equal(ticket.posSale?.registerId, good.id);
    assert.equal(ticket.tableId, null);
    assert.equal(ticket.deliveryAddress, address);
    assert.equal(ticket.deliveryPhone, phone);
    assert.equal(ticket.orderMode, "DELIVERY");
    assert.deepEqual(
      ticket.items.map((item) => item.productName).sort(),
      [meal.name, tea.name].sort(),
    );
    assert.equal(ticket.kitchenTickets.length, 2);
    assert.equal(Number(ticket.posSale?.grandTotal), invoice.amount);
    const [status] = await Promise.all([request(statusUrl), request(callback)]);
    assert.equal(
      ((await status.clone().json()) as { receiptNo: string }).receiptNo,
      ticket.posSale?.receiptNo,
    );
    const publicStatus = await status.text();
    assert.equal(publicStatus.includes(address), false);
    assert.equal(publicStatus.includes(phone), false);
    const deliveries = (await (
      await request("/restaurant/pos/delivery-orders?branchId=" + branch.id, {
        headers,
      })
    ).json()) as {
      id: string;
      deliveryAddress: string;
      deliveryPhone: string | null;
      total: number;
    }[];
    assert.equal(deliveries[0].id, ticket.id);
    assert.equal(deliveries[0].deliveryAddress, address);
    assert.equal(deliveries[0].deliveryPhone, phone);
    assert.equal(deliveries[0].total, invoice.amount);
    assert.deepEqual(
      await (
        await request(
          "/restaurant/pos/delivery-orders?branchId=" + secondBranch.id,
          { headers },
        )
      ).json(),
      [],
    );
    const kitchen = await (
      await request("/restaurant/pos/kitchen-tickets?branchId=" + branch.id, {
        headers,
      })
    ).text();
    assert.ok(
      kitchen.includes(ticket.ticketNo) && kitchen.includes("DELIVERY"),
    );
    assert.equal(kitchen.includes(address), false);
    assert.equal(kitchen.includes(phone), false);
    assert.equal(await prisma.restaurantTicket.count({ where: scope }), 1);
    assert.equal(await prisma.restaurantTable.count({ where: scope }), 0);
    assert.equal(await prisma.posSale.count({ where: scope }), 1);

    await t.test(
      "a delivery invoice issued before phone collection can still settle",
      async () => {
        const payload = { ...(frozen.webhookPayload as Prisma.JsonObject) };
        delete payload.deliveryPhone;
        const legacy = await prisma.qPayInvoice.create({
          data: {
            ...config,
            initiatedById: cashier.id,
            registerId: good.id,
            amount: invoice.amount,
            qrText: "legacy-qr",
            status: "PAID",
            paidAt: new Date(),
            expiresAt: new Date(),
            paymentId: randomUUID(),
            webhookPayload: payload,
          },
        });
        const result = (await (
          await request(menu + "/qpay/status/" + legacy.id)
        ).json()) as { ticket: { id: string } };
        const legacyTicket = await prisma.restaurantTicket.findUniqueOrThrow({
          where: { id: result.ticket.id },
        });
        assert.equal(legacyTicket.deliveryAddress, address);
        assert.equal(legacyTicket.deliveryPhone, null);
      },
    );

    await t.test(
      "standard QPay uses the restaurant's merchant without platform keys",
      async () => {
        const password = "restaurant-test-password";
        const invoiceCode = "DELIVERY-INVOICE";
        await prisma.organization.update({
          where: { id: organization.id },
          data: {
            qpayMerchantKey: password,
            qpayInvoiceCode: invoiceCode,
          },
        });
        let v2Calls = 0;
        bank.post("/auth/token", (req, res) => {
          assert.equal(
            req.get("Authorization"),
            "Basic " +
              Buffer.from(merchantCode + ":" + password).toString("base64"),
          );
          res.json({ access_token: "organization-token", expires_in: 1800 });
        });
        bank.post("/invoice", (req, res) => {
          v2Calls++;
          assert.equal(req.get("Authorization"), "Bearer organization-token");
          assert.equal(req.body.invoice_code, invoiceCode);
          assert.equal(
            req.body.invoice_description,
            organization.name + " - Хүргэлт",
          );
          assert.equal(JSON.stringify(req.body).includes(address), false);
          assert.equal(JSON.stringify(req.body).includes(phone), false);
          res.json({
            invoice_id: req.body.invoice_receiver_code,
            qr_text: "test-qr",
            urls: [],
          });
        });
        await request(
          menu + "/qpay/invoice",
          post({
            deliveryAddress: address,
            deliveryPhone: phone,
            lines: [{ productId: tea.id, qty: 1 }],
          }),
          201,
        );
        assert.equal(v2Calls, 1);
      },
    );
  },
);
