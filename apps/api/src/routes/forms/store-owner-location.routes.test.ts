import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import { createStoreOwnerLocationRouter } from "./store-owner-location.routes";
import {
  STORE_FIELDS,
  STORE_REGISTRATION_SLUG,
  parseStoreLocation,
  withoutUnverifiedLocation,
} from "./store-owner-location";

const phone = "99112233";
const location = {
  lat: 47.918,
  lng: 106.917,
  address: "Улаанбаатар, СБД",
  publishConsent: true,
};
const data = {
  [STORE_FIELDS.name]: "Миний дэлгүүр",
  [STORE_FIELDS.number]: "MGL-001",
  [STORE_FIELDS.phone]: "+976 9911-2233",
  privateOwnerField: "never-public",
  audit: "preserve",
};
let server: Server;
let base: string;
let verified = false;
let statusPhone = phone;
const restores: Array<() => void> = [];
function stub(target: object, key: string, value: unknown) {
  const old: unknown = Reflect.get(target, key);
  Reflect.set(target, key, value);
  restores.push(() => {
    Reflect.set(target, key, old);
  });
}
beforeEach(async () => {
  verified = false;
  statusPhone = phone;
  const app = express();
  app.use(
    express.json(),
    createStoreOwnerLocationRouter({
      createSession: async (number) => ({
        sessionId: "session",
        phone: number,
        shortcode: "1234",
        text: "123456",
        smsUri: "sms:1234?body=123456",
        displayInstruction: "SMS",
        expiresAt: new Date(Date.now() + 300000).toISOString(),
      }),
      getStatus: async (sessionId) => ({
        sessionId,
        phone: statusPhone,
        sessionStatus: verified ? "VERIFIED" : "PENDING",
        expiresAt: new Date(Date.now() + 300000).toISOString(),
      }),
    }),
  );
  server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/forms/${STORE_REGISTRATION_SLUG}`;
});
afterEach(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  while (restores.length) restores.pop()?.();
});
const send = (path: string, body: unknown, token?: string, method = "POST") =>
  fetch(`${base}/location/${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
async function start() {
  const response = await send("start", { phone });
  assert.equal(response.status, 200);
  const result: unknown = await response.json();
  assert.ok(
    result &&
      typeof result === "object" &&
      "challengeToken" in result &&
      typeof result.challengeToken === "string",
  );
  return result.challengeToken;
}
async function ownerToken() {
  const challengeToken = await start();
  verified = true;
  stub(prisma.formResponse, "findMany", async () => [
    { id: "mine", data },
    { id: "other", data: { ...data, [STORE_FIELDS.phone]: "88112233" } },
  ]);
  const response = await send("verify", { challengeToken });
  assert.equal(response.status, 200);
  const result: unknown = await response.json();
  assert.ok(
    result &&
      typeof result === "object" &&
      "stores" in result &&
      Array.isArray(result.stores),
  );
  assert.equal(result.stores.length, 1);
  const store: unknown = result.stores[0];
  assert.ok(
    store &&
      typeof store === "object" &&
      "editToken" in store &&
      typeof store.editToken === "string",
  );
  assert.equal("privateOwnerField" in store, false);
  assert.equal("phone" in store, false);
  return store.editToken;
}

test("registration details require a verified matching phone and tamper-proof challenge", async () => {
  const challengeToken = await start();
  stub(prisma.formResponse, "findMany", async () =>
    assert.fail("Must not read registrations before matching verification"),
  );
  assert.equal((await send("verify", { challengeToken })).status, 403);
  verified = true;
  statusPhone = "88112233";
  assert.equal((await send("verify", { challengeToken })).status, 403);
  assert.equal(
    (await send("verify", { challengeToken: challengeToken + "tampered" }))
      .status,
    401,
  );
});

test("verified owner can change only location, preserving original answers", async () => {
  const token = await ownerToken();
  stub(
    prisma,
    "$transaction",
    async (callback: (tx: typeof prisma) => Promise<unknown>) =>
      callback(prisma),
  );
  stub(prisma.formResponse, "findFirst", async (args: unknown) => {
    assert.deepEqual(args, {
      where: {
        id: "mine",
        form: { slug: STORE_REGISTRATION_SLUG, isActive: true },
      },
      select: { id: true, data: true },
    });
    return { id: "mine", data };
  });
  let saved: unknown;
  stub(prisma.formResponse, "update", async (args: unknown) => {
    saved = args;
    return {};
  });
  const response = await send(
    "mine",
    { location, data: { audit: "overwrite" }, phone: "88112233" },
    token,
    "PUT",
  );
  assert.equal(response.status, 200);
  assert.ok(
    saved &&
      typeof saved === "object" &&
      "data" in saved &&
      saved.data &&
      typeof saved.data === "object" &&
      "data" in saved.data,
  );
  const stored = saved.data.data;
  assert.ok(
    stored &&
      typeof stored === "object" &&
      "audit" in stored &&
      "storeLocation" in stored,
  );
  assert.equal(stored.audit, "preserve");
  assert.ok(
    stored.storeLocation &&
      typeof stored.storeLocation === "object" &&
      "verifiedPhone" in stored.storeLocation,
  );
  assert.equal(stored.storeLocation.verifiedPhone, phone);
});

test("token cannot edit another response, or a registration whose phone changed", async () => {
  const token = await ownerToken();
  assert.equal((await send("other", { location }, token, "PUT")).status, 401);
  stub(
    prisma,
    "$transaction",
    async (callback: (tx: typeof prisma) => Promise<unknown>) =>
      callback(prisma),
  );
  stub(prisma.formResponse, "findFirst", async () => ({
    id: "mine",
    data: { ...data, [STORE_FIELDS.phone]: "88112233" },
  }));
  stub(prisma.formResponse, "update", async () =>
    assert.fail("Must not update another phone's record"),
  );
  assert.equal((await send("mine", { location }, token, "PUT")).status, 403);
});

test("expired, cross-audience, and challenge tokens cannot save a location", async () => {
  const secret = process.env.JWT_SECRET || "dev-secret-change-me";
  for (const options of [
    { audience: "store-owner-location", expiresIn: -1, purpose: "edit" },
    { audience: "community-2003-editor", expiresIn: 300, purpose: "edit" },
    { audience: "store-owner-location", expiresIn: 300, purpose: "verify" },
  ]) {
    const token = jwt.sign(
      { purpose: options.purpose, responseId: "mine", phone },
      secret,
      {
        algorithm: "HS256",
        audience: options.audience,
        expiresIn: options.expiresIn,
      },
    );
    assert.equal((await send("mine", { location }, token, "PUT")).status, 401);
  }
});

test("invalid coordinates, nonboolean consent and empty address are rejected", () => {
  for (const invalid of [
    { ...location, lat: 85.867509 },
    { ...location, lat: NaN },
    { ...location, lng: 200 },
    { ...location, lat: "47.918" },
    { ...location, address: " " },
    { ...location, publishConsent: "true" },
  ])
    assert.equal(parseStoreLocation(invalid), null);
});

test("public map exposes business information only and respects location privacy", async () => {
  stub(prisma.formResponse, "findMany", async () => [
    {
      id: "public",
      data: { ...data, storeLocation: { ...location, verifiedPhone: phone } },
    },
    {
      id: "private",
      data: { ...data, storeLocation: { ...location, publishConsent: false } },
    },
    { id: "pending", data },
    { id: "unverified", data: { ...data, storeLocation: location } },
    {
      id: "phone-changed",
      data: {
        ...data,
        storeLocation: { ...location, verifiedPhone: "88112233" },
      },
    },
  ]);
  const response = await fetch(`${base}/stores/map`);
  assert.equal(response.status, 200);
  const result: unknown = await response.json();
  assert.ok(Array.isArray(result));
  assert.equal(result.length, 5);
  assert.equal(result[0].lat, location.lat);
  assert.equal(result[1].lat, null);
  assert.equal(result[1].address, "");
  assert.equal(result[2].lat, null);
  assert.equal(result[3].lat, null);
  assert.equal(result[4].lat, null);
  assert.equal(JSON.stringify(result).includes(phone), false);
  assert.equal(JSON.stringify(result).includes("privateOwnerField"), false);
  assert.equal(result[0].profileHref, null);
});

test("public form submissions cannot inject a verified location", () => {
  const sanitized = withoutUnverifiedLocation({
    ...data,
    storeLocation: { ...location, verifiedPhone: phone },
  });
  assert.equal("storeLocation" in sanitized, false);
  assert.equal(sanitized[STORE_FIELDS.phone], data[STORE_FIELDS.phone]);
  assert.equal(sanitized.audit, "preserve");
});
