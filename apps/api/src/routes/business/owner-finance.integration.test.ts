import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import { emptyFinanceAmounts } from "@mgl/types";
import {
  parseFinanceUpdate,
  saveFinanceMonth,
  readOrganizationFinance,
} from "../../services/organization-finance";
import ownerFinance from "./owner-finance.routes";
const safe = (() => {
  try {
    const u = new URL(process.env.OWNER_FINANCE_TEST_DATABASE_URL ?? "");
    return (
      u.hostname === "localhost" &&
      u.pathname.endsWith("_test") &&
      process.env.DATABASE_URL === process.env.OWNER_FINANCE_TEST_DATABASE_URL
    );
  } catch {
    return false;
  }
})();
type Report = {
  organizationId: string;
  version: number;
  plan: { annualTarget: string | null; dailyTargets: Record<string, string> };
  annual: {
    income: string;
    expenses: string;
    result: string | null;
    status: string;
    comparison: { percent: string | null };
    uncostedOnlineOrders: number;
    missingOnlineCostMonths: string[];
  };
  day: { income: string; comparison: { target: string | null } };
  months: Array<{ month: string; result: string | null }>;
  selectedMonth: { version: number; amounts: Record<string, string> };
};
test(
  "owner plans, monthly rent and food edits are scoped, concurrent and preserve salary history",
  { skip: !safe },
  async () => {
    const owner = randomUUID(),
      staff = randomUUID(),
      org = randomUUID(),
      other = randomUUID();
    const app = express();
    app.use(express.json(), ownerFinance);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", r));
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const base = `http://127.0.0.1:${addr.port}/business/organizations/${org}/owner-finance/2026`;
    const call = (
      method = "GET",
      body?: unknown,
      user = owner,
      selected = org,
      url = base + "?date=2026-12-23",
    ) =>
      fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwt.sign({ userId: user, role: "USER", organizationId: selected }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    try {
      await prisma.user.createMany({
        data: [owner, staff].map((id) => ({
          id,
          email: `${id}@owner-finance.invalid`,
          passwordHash: "unused",
        })),
      });
      await prisma.organization.createMany({
        data: [org, other].map((id) => ({
          id,
          name: id,
          slug: `owner-${id}`,
          taxId: randomUUID(),
          status: "ACTIVE",
        })),
      });
      await prisma.organizationMember.createMany({
        data: [
          {
            organizationId: org,
            userId: owner,
            createdAt: new Date("2026-01-01T00:00:00Z"),
            role: "OWNER",
          },
          {
            organizationId: org,
            userId: staff,
            createdAt: new Date("2026-01-01T00:00:00Z"),
            role: "STAFF",
          },
          {
            organizationId: other,
            userId: owner,
            createdAt: new Date("2026-01-01T00:00:00Z"),
            role: "OWNER",
          },
        ],
      });
      assert.equal((await call("GET", undefined, staff)).status, 403);
      assert.equal((await call("GET", undefined, owner, other)).status, 403);
      const initial = await call();
      assert.equal(initial.status, 200);
      assert.equal(((await initial.json()) as Report).version, 0);
      // Match the existing monthly-finance read policy without granting edits.
      await prisma.organizationMember.updateMany({
        where: { organizationId: org, userId: staff },
        data: { role: "GENERAL_DIRECTOR" },
      });
      const directorRead = await call("GET", undefined, staff);
      assert.equal(directorRead.status, 200);
      assert.equal(
        directorRead.headers.get("Cache-Control"),
        "private, no-store",
      );
      assert.equal(((await directorRead.json()) as Report).organizationId, org);
      assert.equal(
        (await call("PATCH", { version: 0, annualTarget: "9000" }, staff))
          .status,
        403,
      );
      assert.equal(
        (
          await call(
            "PUT",
            { version: 0, amounts: emptyFinanceAmounts() },
            staff,
            org,
            base + "/months/2026-12",
          )
        ).status,
        403,
      );
      assert.equal((await call("GET", undefined, staff, other)).status, 403);
      assert.equal(
        (
          await call(
            "GET",
            undefined,
            staff,
            other,
            `http://127.0.0.1:${addr.port}/business/organizations/${other}/owner-finance/2026?date=2026-12-23`,
          )
        ).status,
        403,
      );
      const directorToken = jwt.sign(
        {
          userId: staff,
          role: "USER",
          orgRole: "GENERAL_DIRECTOR",
          organizationId: org,
        },
        process.env.JWT_SECRET || "dev-secret-change-me",
      );
      const staleDirectorRead = () =>
        fetch(base + "?date=2026-12-23", {
          headers: { Authorization: `Bearer ${directorToken}` },
        });
      assert.equal((await staleDirectorRead()).status, 200);
      await prisma.organizationMember.updateMany({
        where: { organizationId: org, userId: staff },
        data: { isActive: false },
      });
      assert.equal((await staleDirectorRead()).status, 403);
      await prisma.organizationMember.updateMany({
        where: { organizationId: org, userId: staff },
        data: { isActive: true, role: "ADMIN" },
      });
      assert.equal((await staleDirectorRead()).status, 403);
      await prisma.organizationMember.updateMany({
        where: { organizationId: org, userId: staff },
        data: { role: "STAFF" },
      });
      assert.equal((await staleDirectorRead()).status, 403);
      // Rejected director writes did not create a plan or a cost snapshot.
      assert.equal(
        await prisma.organizationFinancePlan.count({
          where: { organizationId: org },
        }),
        0,
      );
      assert.equal(
        await prisma.organizationFinanceMonth.count({
          where: { organizationId: org },
        }),
        0,
      );
      const concurrent = await Promise.all(
        ["100000", "200000"].map((annualTarget) =>
          call("PATCH", { version: 0, annualTarget }),
        ),
      );
      assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409]);
      let report = (await (await call()).json()) as Report;
      assert.equal(report.version, 1);
      assert.equal(
        (
          await call("PATCH", {
            version: report.version,
            dailyTarget: { date: "2026-12-23", amount: "1000" },
          })
        ).status,
        200,
      );
      report = (await (await call()).json()) as Report;
      assert.equal(report.day.comparison.target, "1000.00");
      assert.ok(report.plan.annualTarget);
      assert.equal(
        (
          await call(
            "PUT",
            {
              version: 0,
              amounts: {
                ...emptyFinanceAmounts(),
                otherIncome: "10000",
                rent: "2000",
                food: "500",
                employerInsurance: "10",
                bonuses: "20",
                supplies: "30",
                cleaning: "40",
              },
            },
            owner,
            org,
            base + "/months/2026-12",
          )
        ).status,
        200,
      );
      report = (await (await call()).json()) as Report;
      assert.equal(report.annual.income, "10000.00");
      assert.equal(report.annual.expenses, "2600.00");
      assert.equal(report.annual.result, "7400.00");
      assert.equal(report.annual.status, "PROFIT");
      assert.equal(report.day.income, "0.00");
      assert.equal(report.selectedMonth.amounts.food, "500.00");
      assert.equal(
        (
          await call(
            "PUT",
            { version: 0, amounts: emptyFinanceAmounts() },
            owner,
            org,
            base + "/months/2026-12",
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await call(
            "PUT",
            { version: 1, amounts: emptyFinanceAmounts() },
            staff,
            org,
            base + "/months/2026-12",
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await call(
            "PUT",
            { version: 1, amounts: emptyFinanceAmounts() },
            owner,
            org,
            base + "/months/2025-12",
          )
        ).status,
        400,
      );
      const oldClient: Record<string, string> = {
        ...emptyFinanceAmounts(),
        otherIncome: "10000",
        rent: "2100",
      };
      for (const key of [
        "food",
        "employerInsurance",
        "bonuses",
        "supplies",
        "cleaning",
      ])
        delete oldClient[key];
      await prisma.$transaction((tx) =>
        saveFinanceMonth(
          tx,
          org,
          "2026-12",
          owner,
          parseFinanceUpdate({
            version: 1,
            inputs: { amounts: oldClient, salaries: [] },
          }),
        ),
      );
      const preserved = await prisma.$transaction((tx) =>
        readOrganizationFinance(tx, org, "2026-12"),
      );
      assert.equal(preserved.inputs.amounts.food, "500.00");
      assert.equal(preserved.inputs.amounts.employerInsurance, "10.00");
      assert.equal(preserved.inputs.amounts.bonuses, "20.00");
      assert.equal(preserved.inputs.amounts.supplies, "30.00");
      assert.equal(preserved.inputs.amounts.cleaning, "40.00");
      const branch = await prisma.branch.create({
        data: {
          name: "Owner test branch",
          address: "City",
          organizationId: org,
        },
      });
      const shift = await prisma.posShift.create({
        data: {
          organizationId: org,
          branchId: branch.id,
          cashierId: staff,
          openingCash: 0,
        },
      });
      const product = await prisma.product.create({
        data: { organizationId: org, name: "Owner test product", price: 150 },
      });
      for (const instant of [
        "2026-12-22T15:59:59.999Z",
        "2026-12-22T16:00:00Z",
        "2026-12-23T16:00:00Z",
      ]) {
        await prisma.posSale.create({
          data: {
            organizationId: org,
            shiftId: shift.id,
            branchId: branch.id,
            cashierId: staff,
            receiptNo: randomUUID(),
            paymentMethod: "CASH",
            subtotal: 150,
            taxTotal: 0,
            discountTotal: 0,
            grandTotal: 150,
            createdAt: new Date(instant),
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
      }
      report = (await (await call()).json()) as Report;
      assert.equal(report.day.income, "150.00");
      assert.equal(report.annual.income, "10450.00");
      // Online settlement is counted once despite provider retries, and cannot
      // claim profit without an immutable cost snapshot.
      await prisma.order.create({
        data: {
          organizationId: org,
          customerId: staff,
          orderNumber: randomUUID(),
          shippingAddress: "Test",
          phone: "00000000",
          subtotal: 50,
          total: 50,
          paymentStatus: "PAID",
          createdAt: new Date("2026-01-01T00:00:00Z"),
          payments: {
            create: [
              {
                method: "CASH",
                status: "PAID",
                amount: 50,
                paidAt: new Date("2026-12-22T16:00:00Z"),
              },
              {
                method: "CASH",
                status: "PAID",
                amount: 50,
                paidAt: new Date("2026-12-23T01:00:00Z"),
              },
            ],
          },
        },
      });
      report = (await (await call()).json()) as Report;
      assert.equal(report.day.income, "200.00");
      assert.equal(report.annual.income, "10500.00");
      assert.equal(report.annual.status, "INCOMPLETE");
      assert.equal(report.annual.result, null);
      assert.equal(report.annual.uncostedOnlineOrders, 1);
      assert.deepEqual(report.annual.missingOnlineCostMonths, ["2026-12"]);
      assert.equal(
        report.months.find((m) => m.month === "2026-12")?.result,
        null,
      );
      const member = await prisma.organizationMember.findFirstOrThrow({
        where: {
          organizationId: org,
          userId: staff,
        },
      });
      await prisma.$transaction((tx) =>
        saveFinanceMonth(
          tx,
          org,
          "2026-11",
          owner,
          parseFinanceUpdate({
            version: 0,
            inputs: {
              amounts: emptyFinanceAmounts(),
              salaries: [{ memberId: member.id, amount: "100" }],
            },
          }),
        ),
      );
      assert.equal(
        (
          await call(
            "PUT",
            { version: 1, amounts: { ...emptyFinanceAmounts(), rent: "50" } },
            owner,
            org,
            base + "/months/2026-11",
          )
        ).status,
        200,
      );
      const salaryKept = await prisma.$transaction((tx) =>
        readOrganizationFinance(tx, org, "2026-11"),
      );
      assert.equal(salaryKept.inputs.salaries[0].amount, "100.00");
      const second = await call(
        "GET",
        undefined,
        owner,
        other,
        `http://127.0.0.1:${addr.port}/business/organizations/${other}/owner-finance/2026?date=2026-12-23`,
      );
      assert.equal(second.status, 200);
      assert.equal(((await second.json()) as Report).plan.annualTarget, null);
      await prisma.organizationMember.updateMany({
        where: { organizationId: org, userId: owner },
        data: { role: "STAFF" },
      });
      assert.equal((await call()).status, 403);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
      await prisma.organizationFinancePlan.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.organizationFinanceMonth.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.posSaleLine.deleteMany({
        where: { sale: { organizationId: org } },
      });
      await prisma.posSale.deleteMany({ where: { organizationId: org } });
      await prisma.posShift.deleteMany({ where: { organizationId: org } });
      await prisma.paymentAttempt.deleteMany({
        where: { order: { organizationId: org } },
      });
      await prisma.order.deleteMany({ where: { organizationId: org } });
      await prisma.product.deleteMany({ where: { organizationId: org } });
      await prisma.branch.deleteMany({ where: { organizationId: org } });
      await prisma.organizationMember.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.organization.deleteMany({
        where: { id: { in: [org, other] } },
      });
      await prisma.user.deleteMany({ where: { id: { in: [owner, staff] } } });
      await prisma.$disconnect();
    }
  },
);
