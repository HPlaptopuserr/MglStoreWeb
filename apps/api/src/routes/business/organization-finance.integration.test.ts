import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import {
  emptyFinanceAmounts,
  type OrganizationFinanceReport,
} from "@mgl/types";
import { parseFinanceUpdate } from "../../services/organization-finance";
import finance from "./organization-finance.routes";
import partners from "./partners.routes";
import auth from "../auth/auth.routes";

test("monthly finance rejects ambiguous salary rows and invalid amounts", () => {
  const row = { memberId: "employee", amount: "0.01" };
  const amounts = emptyFinanceAmounts();
  assert.throws(() =>
    parseFinanceUpdate({
      version: 0,
      inputs: { amounts, salaries: [row, row] },
    }),
  );
  for (const rent of ["-1", "0.001", "Infinity", "", 10]) {
    assert.throws(() =>
      parseFinanceUpdate({
        version: 0,
        inputs: { amounts: { ...amounts, rent }, salaries: [] },
      }),
    );
  }
});

const testUrl = process.env.FINANCE_TEST_DATABASE_URL;
test(
  "director assignments, monthly earnings and employee salaries stay with the selected company",
  { skip: !testUrl },
  async () => {
    const db = new URL(testUrl!);
    assert.ok(["127.0.0.1", "localhost"].includes(db.hostname));
    assert.match(db.pathname, /^\/mgl_finance_check_\w+$/);
    assert.equal(process.env.DATABASE_URL, testUrl);
    const app = express();
    app.use(express.json(), finance, partners);
    app.use("/auth", auth);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const suffix = randomUUID();
    const orgIds = [0, 1, 2].map((i) => suffix + "-company-" + i);
    const [first, second, third] = orgIds;
    const [director, owner, employee] = ["director", "owner", "employee"].map(
      (key) => suffix + key,
    );
    const users = [director, owner, employee];
    const month = "2026-12";
    const from = new Date("2026-11-30T16:00:00Z");
    const admin = jwt.sign(
      { userId: owner, role: "ADMIN" },
      process.env.JWT_SECRET || "dev-secret-change-me",
    );
    const token = (userId: string, organizationId: string) =>
      jwt.sign(
        { userId, role: "USER", organizationId },
        process.env.JWT_SECRET || "dev-secret-change-me",
      );
    const call = (path: string, auth: string, method = "GET", body?: unknown) =>
      fetch("http://127.0.0.1:" + address.port + path, {
        method,
        headers: {
          Authorization: "Bearer " + auth,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const businessPath = (org: string, period = month) =>
      "/business/organizations/" + org + "/monthly-finance/" + period;
    const adminPath = (org: string) =>
      "/admin/organizations/" + org + "/monthly-finance/" + month;
    async function read(
      org: string,
      userId = director,
      period = month,
    ): Promise<OrganizationFinanceReport> {
      const response = await call(
        businessPath(org, period),
        token(userId, org),
      );
      assert.equal(response.status, 200);
      assert.match(response.headers.get("cache-control") ?? "", /no-store/);
      return response.json();
    }
    try {
      await prisma.user.createMany({
        data: users.map((id) => ({ id, email: id + "@example.invalid" })),
      });
      await prisma.organization.createMany({
        data: orgIds.map((id) => ({ id, name: id, slug: id, taxId: id })),
      });
      await prisma.organizationMember.createMany({
        data: [
          ...[first, second].map((organizationId) => ({
            organizationId,
            userId: owner,
            role: "OWNER" as const,
          })),
          {
            organizationId: first,
            userId: director,
            role: "STAFF",
            isPrimary: true,
          },
          { organizationId: third, userId: director, role: "STAFF" },
        ],
      });
      const payrollMember = await prisma.organizationMember.create({
        data: {
          organizationId: first,
          userId: employee,
          createdAt: from,
          workforceDisplayName: "Болор",
        },
      });
      const assign = await call(
        "/partners/" + first + "/members/" + director + "/role",
        admin,
        "PATCH",
        { role: "GENERAL_DIRECTOR" },
      );
      assert.equal(assign.status, 200, await assign.text());
      const grant = await call(
        "/partners/" + second + "/members",
        admin,
        "POST",
        {
          fullName: "Захирал",
          email: director + "@example.invalid",
          role: "GENERAL_DIRECTOR",
        },
      );
      assert.equal(grant.status, 201, await grant.text());
      assert.equal(
        await prisma.organizationMember.count({
          where: { userId: director, role: "GENERAL_DIRECTOR" },
        }),
        2,
      );
      assert.equal(
        await prisma.organizationMember.count({
          where: { userId: owner, role: "OWNER" },
        }),
        2,
      );
      assert.equal((await read(second)).result, null);
      const switched = await call(
        "/auth/vendor/switch-organization",
        token(director, first),
        "POST",
        { organizationId: second },
      );
      assert.equal(switched.status, 200);
      const session: {
        accessToken: string;
        user: { orgRole: string; organizations: { role: string }[] };
      } = await switched.json();
      assert.equal(session.user.orgRole, "GENERAL_DIRECTOR");
      assert.equal(
        session.user.organizations.filter((m) => m.role === "GENERAL_DIRECTOR")
          .length,
        2,
      );
      assert.equal(
        (await call(businessPath(second), session.accessToken)).status,
        200,
      );
      assert.equal(
        (await call(businessPath(first), token(director, second))).status,
        403,
      );
      assert.equal(
        (await call(businessPath(third), token(director, third))).status,
        403,
      );
      assert.equal(
        (await call(adminPath(first), token(director, first))).status,
        403,
      );

      const branch = await prisma.branch.create({
        data: { name: "Салбар", address: "Хот", organizationId: first },
      });
      const shift = await prisma.posShift.create({
        data: {
          organizationId: first,
          branchId: branch.id,
          cashierId: employee,
          openingCash: 0,
        },
      });
      const product = await prisma.product.create({
        data: { organizationId: first, name: "Бараа", price: 150 },
      });
      const sale = {
        organizationId: first,
        shiftId: shift.id,
        branchId: branch.id,
        cashierId: employee,
        paymentMethod: "CASH",
        subtotal: 150,
        taxTotal: 0,
        discountTotal: 0,
        grandTotal: 150,
        createdAt: from,
      };
      await prisma.posSale.create({
        data: {
          ...sale,
          receiptNo: suffix,
          lines: {
            create: {
              productId: product.id,
              productName: product.name,
              qty: 1,
              unitPrice: 150,
              taxAmount: 0,
              discount: 0,
              lineTotal: 150,
              costTotal: 30,
            },
          },
        },
      });
      await prisma.posSale.createMany({
        data: [
          { ...sale, receiptNo: suffix + "void", status: "VOIDED" },
          {
            ...sale,
            receiptNo: suffix + "next",
            createdAt: new Date("2026-12-31T16:00:00Z"),
          },
        ],
      });
      const order = {
        organizationId: first,
        customerId: employee,
        total: "40.49",
        subtotal: "40.49",
        shippingAddress: "-",
        phone: "-",
        createdAt: new Date("2026-11-01T00:00:00Z"),
      };
      await prisma.order.create({
        data: {
          ...order,
          orderNumber: suffix,
          paymentStatus: "PAID",
          payments: {
            create: [
              { amount: "40.49", method: "QPAY", status: "PAID", paidAt: from },
              {
                amount: "40.49",
                method: "QPAY",
                status: "PAID",
                paidAt: new Date("2027-01-01T00:00:00Z"),
              },
            ],
          },
        },
      });
      await prisma.order.create({
        data: { ...order, orderNumber: suffix + "pending", createdAt: from },
      });
      assert.equal((await read(first)).income, "190.49");
      assert.equal((await read(first, director, "2027-01")).income, "150.00");
      const inputs = {
        amounts: { ...emptyFinanceAmounts(), otherIncome: "2.01", rent: "15" },
        salaries: [{ memberId: payrollMember.id, amount: "80.25" }],
      };
      const save = (org: string, version: number, body = inputs) =>
        call(adminPath(org), admin, "PUT", { version, inputs: body });
      assert.equal((await save(second, 0)).status, 400);
      const saves = await Promise.all([save(first, 0), save(first, 0)]);
      assert.deepEqual(saves.map((r) => r.status).sort(), [200, 409]);
      const report = await read(first);
      assert.deepEqual(await read(first, owner), report);
      assert.equal(report.income, "192.50");
      assert.equal(report.payroll, "80.25");
      assert.equal(report.expenses, "125.25");
      assert.equal(report.result, "67.25");
      assert.equal(report.expenseCategories[0].label, "Ажилчдын цалин");
      assert.equal(report.salaries[0].name, "Болор");
      assert.deepEqual((await read(second)).salaries, []);
      assert.equal(
        (
          await save(first, 1, {
            ...inputs,
            amounts: { ...inputs.amounts, rent: "115" },
          })
        ).status,
        200,
      );
      assert.equal((await read(first)).result, "-32.75");
      assert.equal(
        (
          await save(first, 2, {
            ...inputs,
            amounts: { ...inputs.amounts, rent: "82.25" },
          })
        ).status,
        200,
      );
      assert.equal((await read(first)).result, "0.00");
      await prisma.organizationMember.updateMany({
        where: { organizationId: first, userId: director },
        data: { isActive: false },
      });
      assert.equal(
        (await call(businessPath(first), token(director, first))).status,
        403,
      );
      assert.equal((await read(second)).organizationId, second);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await prisma.posSale.deleteMany({ where: { organizationId: first } });
      await prisma.posShift.deleteMany({ where: { organizationId: first } });
      await prisma.branch.deleteMany({ where: { organizationId: first } });
      await prisma.product.deleteMany({ where: { organizationId: first } });
      await prisma.paymentAttempt.deleteMany({
        where: { order: { organizationId: first } },
      });
      await prisma.order.deleteMany({ where: { organizationId: first } });
      await prisma.organizationFinanceMonth.deleteMany({
        where: { organizationId: { in: orgIds } },
      });
      await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      await prisma.$disconnect();
    }
  },
);
