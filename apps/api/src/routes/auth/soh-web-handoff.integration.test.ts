import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { prisma } from "@mgl/database";
import bcrypt from "bcryptjs";
import express from "express";
import authRoutes from "./auth.routes";
import sohRoutes from "../soh";

const database = new URL(process.env.DATABASE_URL ?? "http://disabled");
const enabled =
  process.env.SOH_INTEGRATION === "1" &&
  ["127.0.0.1", "localhost"].includes(database.hostname) &&
  database.pathname.startsWith("/soh_test_");

test("SOH handoff binds a mobile session and only exchanges a valid code once", { skip: !enabled }, async (t) => {
  const app = express();
  app.use(express.json());
  app.use("/auth", authRoutes);
  app.use("/api/soh", sohRoutes);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = origin + "/auth";
  const password = randomUUID();
  const resident = await prisma.user.create({
    data: {
      email: `soh-handoff-${randomUUID()}@example.test`,
      passwordHash: await bcrypt.hash(password, 4),
    },
  });
  t.after(async () => {
    server.close();
    await prisma.user.delete({ where: { id: resident.id } });
    await prisma.$disconnect();
  });

  const post = (path: string, body: object, token?: string) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  const ok = async <T>(response: Response): Promise<T> => {
    assert.ok(response.ok, await response.clone().text());
    return response.json() as Promise<T>;
  };
  const issuePath = "/web/soh-handoff";
  const exchangePath = issuePath + "/exchange";
  assert.equal((await post(issuePath, {})).status, 401);
  assert.equal((await post(exchangePath, { code: "malformed" })).status, 400);

  const login = await ok<{ accessToken: string; refreshToken: string }>(
    await post("/login", { email: resident.email, password }),
  );
  const refreshed = await ok<{ accessToken: string }>(
    await post("/refresh", { refreshToken: login.refreshToken }),
  );
  const issue = async (token = refreshed.accessToken) =>
    (await ok<{ code: string }>(await post(issuePath, {}, token))).code;

  const superseded = await issue(login.accessToken);
  const code = await issue();
  assert.equal((await post(exchangePath, { code: superseded })).status, 401);

  const attempts = await Promise.all([
    post(exchangePath, { code }),
    post(exchangePath, { code }),
  ]);
  assert.deepEqual(attempts.map((attempt) => attempt.status).sort(), [200, 401]);
  const success = attempts.find((attempt) => attempt.ok);
  assert.ok(success);
  assert.equal(success.headers.get("cache-control"), "no-store");
  const web = await ok<{ user: { id: string }; accessToken: string }>(success);
  assert.equal(web.user.id, resident.id);
  assert.equal((await post(issuePath, {}, web.accessToken)).status, 401);

  const residentGet = (path: string, token = web.accessToken) =>
    fetch(origin + path, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await residentGet("/api/soh/resident")).status, 200);
  assert.deepEqual(
    await ok(await residentGet("/api/soh/agreements")),
    { agreements: [], emailVerified: false },
  );
  assert.equal((await residentGet("/api/soh/resident/homes/search?q=test")).status, 200);
  assert.equal((await residentGet("/api/soh/associations")).status, 403);
  assert.equal((await residentGet("/auth/me")).status, 401);

  const expired = await issue();
  const session = await prisma.userSession.findFirstOrThrow({
    where: { userId: resident.id },
  });
  await prisma.sohWebHandoff.update({
    where: { sessionId: session.id },
    data: { expiresAt: new Date(0) },
  });
  assert.equal((await post(exchangePath, { code: expired })).status, 401);

  const revoked = await issue();
  await prisma.userSession.update({
    where: { id: session.id },
    data: { revokedAt: new Date() },
  });
  assert.equal((await post(exchangePath, { code: revoked })).status, 401);
  assert.equal((await residentGet("/api/soh/resident")).status, 401);

  await prisma.user.update({ where: { id: resident.id }, data: { role: "ADMIN" } });
  const organizationLogin = await ok<{ accessToken: string }>(
    await post("/login", { email: resident.email, password }),
  );
  const organizationCode = await issue(organizationLogin.accessToken);
  const organizationWeb = await ok<{ accessToken: string }>(
    await post(exchangePath, { code: organizationCode }),
  );
  assert.equal((await residentGet("/api/soh/resident", organizationWeb.accessToken)).status, 200);
  assert.equal((await residentGet("/api/soh/associations", organizationWeb.accessToken)).status, 403);
});
