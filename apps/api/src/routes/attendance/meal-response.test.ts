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

test("daily answers require scoped attendance, update one employee/day, and only Nomad Mongol can read active group counts", async (t) => {
  const stub = (target: object, key: string, replacement: unknown) => {
    const old: unknown = Reflect.get(target, key);
    Reflect.set(target, key, replacement);
    t.after(() => {
      Reflect.set(target, key, old);
    });
  };
  let connected = false;
  let enabled = true;
  stub(prisma.groupCompany, "findFirst", async (args: { where: unknown }) => {
    assert.deepEqual(args.where, {
      groupId: "d82bdb03-bb2d-4ba9-ab19-080e45576fe3",
      organizationId: "company",
      disconnectedAt: null,
    });
    return connected ? { id: "active-link" } : null;
  });
  let attended = false;
  let membership = true;
  const nomad = "e4d1bc1f-3245-49db-b527-c82a3c69d92d";
  let currentOrg = "company";
  let nomadConnected = true;
  let choice: boolean | null = null;
  let writes = 0;
  stub(prisma.organizationMember, "findFirst", async () =>
    membership
      ? {
          organizationId: currentOrg,
          role: "OWNER",
          capabilities: [],
          organization: { businessAttendanceEnabled: enabled },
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
  stub(prisma.organization, "findMany", async (args: { where: unknown }) => {
    assert.deepEqual(args.where, {
      status: "ACTIVE",
      deletedAt: null,
      groupCompanies: { some: {
        groupId: "d82bdb03-bb2d-4ba9-ab19-080e45576fe3",
        disconnectedAt: null,
      } },
    });
    return [
      { id: "client-company", name: "Client" },
      ...(nomadConnected ? [{ id: nomad, name: "Nomad Mongol Restaurant" }] : []),
    ];
  });
  stub(
    prisma.dailyMealResponse,
    "groupBy",
    async (args: {
      where: { organizationId: { in: string[] }; date: Date };
    }) => {
      assert.deepEqual(args.where.organizationId.in, ["client-company", nomad]);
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
  const readMeal = () =>
    fetch(`${base}/attendance/meal-response`, { headers }).then((r) =>
      r.json(),
    );
  const denied = { date: mealDay().key, eligible: false, willEat: null };
  assert.deepEqual(await readMeal(), denied);
  assert.equal(
    (
      await save({
        date: mealDay().key,
        willEat: true,
        groupId: "d82bdb03-bb2d-4ba9-ab19-080e45576fe3",
      })
    ).status,
    403,
  );
  assert.equal(writes, 0);
  connected = true;
  enabled = false;
  assert.deepEqual(await readMeal(), denied);
  assert.equal(
    (await save({ date: mealDay().key, willEat: true })).status,
    403,
  );
  enabled = true;
  assert.deepEqual(
    await fetch(`${base}/attendance/meal-response`, { headers }).then(
      (response) => response.json(),
    ),
    { date: mealDay().key, eligible: true, willEat: null },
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
    { date: mealDay().key, eligible: true, willEat: false },
  );
  connected = false;
  assert.deepEqual(await readMeal(), denied);
  assert.equal(
    (await save({ date: mealDay().key, willEat: true })).status,
    403,
  );
  assert.equal(writes, 2);
  connected = true;
  membership = false;
  assert.equal(
    (await save({ date: mealDay().key, willEat: true })).status,
    403,
  );
  membership = true;
  const reportUrl = `${base}/restaurant/contract-meals/daily-counts?date=2026-12-13`;
  assert.equal((await fetch(reportUrl, { headers })).status, 403);
  assert.equal((await fetch(reportUrl + "&organizationId=" + nomad, { headers })).status, 403);
  currentOrg = nomad;
  const restaurantHeaders = {
    Authorization: `Bearer ${jwt.sign({ userId: "employee", organizationId: nomad, role: "USER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
  };
  const read = (url: string) => fetch(url, { headers: restaurantHeaders });
  assert.equal((await read(reportUrl + "&organizationId=other")).status, 403);
  assert.equal((await read(reportUrl.replace("2026-12-13", "2026-02-30"))).status, 400);
  nomadConnected = false;
  assert.equal((await read(reportUrl)).status, 403);
  nomadConnected = true;
  const reportResponse = await read(reportUrl);
  assert.equal(reportResponse.status, 200);
  assert.match(reportResponse.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await reportResponse.json(), {
    date: "2026-12-13",
    totalEating: 12,
    companies: [
      { companyId: "client-company", companyName: "Client", eating: 12, notEating: 3 },
      { companyId: nomad, companyName: "Nomad Mongol Restaurant", eating: 0, notEating: 0 },
    ],
  });
});
