import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import mealRouter from "./meal-response.routes";
import contractRouter from "../operations/pos/contract-meals.routes";
import { mealDay, parseMealDate } from "./meal-response.policy";

test("meal days use Mongolia midnight and reject impossible dates", () => {
  const day = mealDay(new Date("2026-12-13T16:00:00Z"));
  assert.equal(day.key, "2026-12-14");
  assert.equal(day.attendanceFrom.toISOString(), "2026-12-13T16:00:00.000Z");
  assert.equal(day.attendanceTo.toISOString(), "2026-12-14T16:00:00.000Z");
  assert.equal(parseMealDate("2026-02-30"), null);
  assert.equal(parseMealDate("2026-13-01"), null);
  assert.equal(parseMealDate(["2026-12-13"]), null);
});

test("daily answers require scoped attendance, update one employee/day, and reports stay within restaurant contracts", async (t) => {
  const stub = (target: object, key: string, replacement: unknown) => {
    const old: unknown = Reflect.get(target, key);
    Reflect.set(target, key, replacement);
    t.after(() => {
      Reflect.set(target, key, old);
    });
  };
  let attended = false;
  let membership = true;
  let choice: boolean | null = null;
  let writes = 0;
  stub(prisma.organizationMember, "findFirst", async () =>
    membership
      ? {
          organizationId: "company",
          role: "OWNER",
          capabilities: [],
          organization: { businessAttendanceEnabled: true },
        }
      : null,
  );
  stub(prisma.organizationDailyActivity, "upsert", async () => ({}));
  stub(
    prisma.attendanceRecord,
    "findFirst",
    async (args: {
      where: {
        userId: string;
        organizationId: string;
        clockIn: { gte: Date; lt: Date };
      };
    }) => {
      assert.equal(args.where.organizationId, "company");
      assert.equal(args.where.userId, "employee");
      assert.equal(
        args.where.clockIn.lt.getTime() - args.where.clockIn.gte.getTime(),
        86_400_000,
      );
      return attended ? { id: "attendance" } : null;
    },
  );
  stub(prisma.dailyMealResponse, "findUnique", async () =>
    choice === null ? null : { willEat: choice },
  );
  stub(
    prisma.dailyMealResponse,
    "upsert",
    async (args: {
      where: {
        organizationId_userId_date: {
          organizationId: string;
          userId: string;
          date: Date;
        };
      };
      update: { willEat: boolean };
    }) => {
      assert.deepEqual(args.where.organizationId_userId_date, {
        organizationId: "company",
        userId: "employee",
        date: mealDay().date,
      });
      writes++;
      choice = args.update.willEat;
      return { willEat: choice };
    },
  );
  stub(prisma.user, "findUnique", async () => ({
    id: "employee",
    role: "USER",
    isActive: true,
    deletedAt: null,
  }));
  stub(prisma.organization, "findUnique", async () => ({
    id: "company",
    status: "ACTIVE",
    deletedAt: null,
  }));
  stub(
    prisma.restaurantMealContract,
    "findMany",
    async (args: { where: { organizationId: string; status: string } }) => {
      assert.equal(args.where.organizationId, "company");
      assert.equal(args.where.status, "ACTIVE");
      return [
        {
          id: "contract",
          customerOrganization: "Client",
          customerRegisterNo: "1234567",
        },
        {
          id: "duplicate-contract",
          customerOrganization: "Client",
          customerRegisterNo: "1234567",
        },
        {
          id: "unlinked",
          customerOrganization: "Unlinked",
          customerRegisterNo: null,
        },
      ];
    },
  );
  stub(
    prisma.organization,
    "findMany",
    async (args: { where: { taxId: { in: string[] } } }) => {
      assert.ok(args.where.taxId.in.every((value) => value === "1234567"));
      return [{ id: "client-company", taxId: "1234567" }];
    },
  );
  stub(
    prisma.dailyMealResponse,
    "groupBy",
    async (args: {
      where: { organizationId: { in: string[] }; date: Date };
    }) => {
      assert.deepEqual(args.where.organizationId.in, ["client-company"]);
      assert.equal(args.where.date.toISOString(), "2026-12-13T00:00:00.000Z");
      return [
        {
          organizationId: "client-company",
          willEat: true,
          _count: { _all: 12 },
        },
        {
          organizationId: "client-company",
          willEat: false,
          _count: { _all: 3 },
        },
      ];
    },
  );
  const app = express();
  app.use(express.json(), mealRouter, contractRouter);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${jwt.sign({ userId: "employee", organizationId: "company", role: "USER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
  };
  const save = (body: unknown) =>
    fetch(`${base}/attendance/meal-response`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  assert.equal((await fetch(`${base}/attendance/meal-response`)).status, 401);
  assert.deepEqual(
    await fetch(`${base}/attendance/meal-response`, { headers }).then(
      (response) => response.json(),
    ),
    { date: mealDay().key, willEat: null },
  );
  assert.equal(
    (await save({ date: mealDay().key, willEat: "yes" })).status,
    400,
  );
  assert.equal((await save({ date: "2020-01-01", willEat: true })).status, 409);
  assert.equal(
    (await save({ date: mealDay().key, willEat: true })).status,
    409,
  );
  assert.equal(writes, 0);
  attended = true;
  assert.equal(
    (
      await save({
        date: mealDay().key,
        willEat: true,
        organizationId: "other",
        userId: "other",
      })
    ).status,
    200,
  );
  assert.equal(choice, true);
  assert.equal(
    (await save({ date: mealDay().key, willEat: false })).status,
    200,
  );
  assert.equal(choice, false);
  assert.deepEqual(
    await fetch(`${base}/attendance/meal-response`, { headers }).then(
      (response) => response.json(),
    ),
    { date: mealDay().key, willEat: false },
  );
  membership = false;
  assert.equal(
    (await save({ date: mealDay().key, willEat: true })).status,
    403,
  );
  membership = true;
  const reportUrl = `${base}/restaurant/contract-meals/daily-counts?date=2026-12-13`;
  assert.equal(
    (await fetch(`${reportUrl}&organizationId=other`, { headers })).status,
    403,
  );
  assert.equal(
    (
      await fetch(
        `${base}/restaurant/contract-meals/daily-counts?date=2026-02-30`,
        { headers },
      )
    ).status,
    400,
  );
  const reportResponse = await fetch(reportUrl, { headers });
  assert.equal(reportResponse.status, 200);
  const report = (await reportResponse.json()) as {
    totalEating: number;
    companies: { linked: boolean; eating: number; notEating: number }[];
  };
  assert.equal(report.totalEating, 12);
  assert.deepEqual(report.companies[0], {
    contractId: "contract",
    companyId: "client-company",
    companyName: "Client",
    registerNo: "1234567",
    linked: true,
    eating: 12,
    notEating: 3,
  });
  assert.equal(report.companies[2]?.linked, false);
  assert.equal(report.companies[2]?.eating, 0);
});
