import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import router from "./attendance.routes";

test("disabled attendance rejects new clock-in while preserving scoped clock-out and its zone checks", async () => {
  const restores: (() => void)[] = [];
  const stub = (target: object, key: string, value: unknown) => {
    const old: unknown = Reflect.get(target, key);
    Reflect.set(target, key, value);
    restores.push(() => {
      Reflect.set(target, key, old);
    });
  };
  stub(prisma.organizationMember, "findFirst", async () => ({
    organizationId: "verified-org",
    role: "STAFF",
    capabilities: [],
    organization: { businessAttendanceEnabled: false },
  }));
  stub(prisma.organization, "updateMany", async () => ({ count: 0 }));
  stub(prisma.organizationDailyActivity, "upsert", async () => ({}));
  stub(
    prisma.attendanceRecord,
    "findFirst",
    async ({
      where,
    }: {
      where: { organizationId: string; userId: string };
    }) => {
      assert.equal(where.organizationId, "verified-org");
      assert.equal(where.userId, "staff");
      return {
        id: "open-record",
        clockIn: new Date("2026-12-04T08:00:00Z"),
        zone: { lat: 47, lng: 106, radiusMeters: 100 },
      };
    },
  );
  stub(
    prisma.attendanceRecord,
    "update",
    async ({ data }: { data: { clockOut: Date } }) => ({
      id: "open-record",
      clockOut: data.clockOut,
    }),
  );
  const app = express();
  app.use(express.json(), router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${jwt.sign({ userId: "staff", organizationId: "verified-org", role: "USER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
  };
  try {
    const send = (path: string, body: unknown) =>
      fetch(`${base}${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    assert.equal(
      (
        await send("/attendance/clock-in", {
          zoneId: "zone",
          lat: 47,
          lng: 106,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await send("/attendance/clock-out", {
          lat: 47,
          lng: 106,
          clockOutAt: "2026-12-04T09:00:00Z",
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await send("/attendance/clock-out", {
          lat: 48,
          lng: 106,
          clockOutAt: "2026-12-04T09:00:00Z",
        })
      ).status,
      400,
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    while (restores.length) restores.pop()?.();
  }
});
