import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { Prisma, type CardPaymentAttempt } from "@prisma/client";
import { prisma } from "@mgl/database";
import router from "./minu-webhook.routes";

let server: Server;
let url: string;
let saved: CardPaymentAttempt;
let audits: unknown[];
let lostWrite: boolean;
let lookups: number;
const restores: Array<() => void> = [];
const originalUsername = process.env.MINU_AGENT_WEBHOOK_USERNAME;
const originalPassword = process.env.MINU_AGENT_WEBHOOK_PASSWORD;
const body = { invoice: "MGL-test", branchId: "1", terminalId: "terminal", status: "000", error: "true" };
const authorization = `Basic ${Buffer.from("webhook:secret").toString("base64")}`;
function stub(target: object, key: string, value: unknown) {
  const original: unknown = Reflect.get(target, key);
  Reflect.set(target, key, value);
  restores.push(() => { Reflect.set(target, key, original); });
}
async function send(value: unknown = body, auth = authorization) {
  return fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: auth },
    body: JSON.stringify(value) });
}
before(async () => {
  const app = express();
  app.use(express.json(), router);
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/pos/payments/minu/webhook`;
});
after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });
beforeEach(() => {
  process.env.MINU_AGENT_WEBHOOK_USERNAME = "webhook";
  process.env.MINU_AGENT_WEBHOOK_PASSWORD = "secret";
  saved = { id: "attempt", organizationId: "org", registerId: "register", terminalId: "terminal",
    bridgeUrl: null, amount: new Prisma.Decimal(9000), status: "PENDING", transactionId: null,
    traceno: null, message: null, consumedAt: null, saleReference: null, initiatedById: null,
    createdAt: new Date(), updatedAt: new Date(), providerPayload: {
      provider: "MINU_AGENT", invoice: "MGL-test", branchId: "1", terminalGuardVersion: 1 },
  };
  audits = []; lostWrite = false; lookups = 0;
  stub(prisma.cardPaymentAttempt, "findMany", async () => { lookups++; return [saved]; });
  stub(prisma.cardPaymentAttempt, "findUniqueOrThrow", async () => saved);
  const tx = {
    $executeRaw: async () => 0,
    cardPaymentAttempt: { updateMany: async (args: {
      where: { updatedAt: Date; status: { in: string[] } };
      data: { status: CardPaymentAttempt["status"]; providerPayload: Prisma.JsonValue; transactionId?: string; traceno?: string | null };
    }) => {
      if (lostWrite || !args.where.status.in.includes(saved.status) || saved.consumedAt || saved.saleReference)
        return { count: 0 };
      saved = { ...saved, ...args.data, updatedAt: new Date() };
      return { count: 1 };
    } },
    auditLog: { create: async (value: unknown) => { audits.push(value); return {}; } },
  };
  stub(prisma, "$transaction", async (callback: (client: typeof tx) => Promise<void>) => callback(tx));
});
afterEach(() => {
  while (restores.length) restores.pop()?.();
  if (originalUsername === undefined) delete process.env.MINU_AGENT_WEBHOOK_USERNAME;
  else process.env.MINU_AGENT_WEBHOOK_USERNAME = originalUsername;
  if (originalPassword === undefined) delete process.env.MINU_AGENT_WEBHOOK_PASSWORD;
  else process.env.MINU_AGENT_WEBHOOK_PASSWORD = originalPassword;
});

test("missing configuration and wrong Basic auth do not read payments", async () => {
  delete process.env.MINU_AGENT_WEBHOOK_PASSWORD;
  assert.equal((await send()).status, 503);
  process.env.MINU_AGENT_WEBHOOK_PASSWORD = "secret";
  assert.equal((await send(body, "Bearer fake")).status, 401);
  assert.equal(lookups, 0);
});
test("documented approval resolves the original attempt with one audit on duplicate delivery", async () => {
  assert.equal((await send()).status, 200);
  assert.equal(saved.status, "APPROVED");
  assert.equal(saved.transactionId, "MGL-test");
  assert.equal(saved.saleReference, null);
  assert.equal(saved.consumedAt, null);
  assert.equal((await send()).status, 200);
  assert.equal(audits.length, 1);
  assert.equal((await send({ ...body, status: "DECLINED" })).status, 200);
  assert.equal(saved.status, "APPROVED");
});
test("unknown callback stays pending; merchant mismatch is rejected", async () => {
  assert.equal((await send({ ...body, status: null })).status, 200);
  assert.equal(saved.status, "PENDING");
  assert.equal(audits.length, 0);
  assert.equal((await send({ ...body, branchId: "other" })).status, 409);
  assert.equal((await send({ ...body, amount: 100 })).status, 409);
  assert.equal((await send({})).status, 400);
});
test("a concurrent poll cannot cause an approval webhook to be silently lost", async () => {
  lostWrite = true;
  assert.equal((await send()).status, 503);
  assert.equal(saved.status, "PENDING");
  assert.equal(audits.length, 0);
  lostWrite = false;
  assert.equal((await send()).status, 200);
  assert.equal(saved.status, "APPROVED");
});
test("consumed payment callbacks do not change a sale or payment", async () => {
  saved = { ...saved, status: "APPROVED", consumedAt: new Date(), saleReference: "POS-existing" };
  assert.equal((await send({ ...body, status: "DECLINED" })).status, 200);
  assert.equal(saved.status, "APPROVED");
  assert.equal(saved.saleReference, "POS-existing");
  assert.equal(audits.length, 0);
});
