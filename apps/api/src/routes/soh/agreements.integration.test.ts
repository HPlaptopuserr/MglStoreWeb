import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import { createSohWebSession } from "../../services/soh/web-session";
import router from "./index";

const url = new URL(process.env.DATABASE_URL || "http://disabled");
const enabled = process.env.SOH_INTEGRATION === "1" &&
  ["127.0.0.1", "localhost"].includes(url.hostname) && url.pathname.startsWith("/soh_test_");

type Agreement = {
  id: string; role: "OWNER" | "TENANT" | "RESIDENT"; content: string; contentHash: string;
  status: "PENDING" | "ACCEPTED" | "REVOKED"; acceptedAt: string | null;
};

test("SOH agreement shares a unit without sharing billing access and preserves exact consent", { skip: !enabled }, async (t) => {
  const app = express();
  app.use(express.json());
  app.use("/api/soh", router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await prisma.$disconnect();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/soh`;
  const key = randomUUID();
  const [admin, owner, tenant, stranger] = await Promise.all(
    ["Админ Бат", "Өмчлөгч Энх", "Түрээслэгч Нараа", "Бусад хүн"].map((fullName, index) => {
      const email = `agreement-${index}-${key}@example.test`;
      return prisma.user.create({ data: {
        email, emailVerified: true, profile: { create: { fullName } },
        sohEmailVerification: { create: { email, expiresAt: new Date(), verifiedAt: new Date(), codeHash: "" } },
      } });
    }),
  );

  const call = (userId: string, path: string, method = "GET", body?: object, embedded?: string) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${embedded ?? jwt.sign({ userId, role: "USER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const json = async <T>(reply: Response, status = 200): Promise<T> => {
    assert.equal(reply.status, status, await reply.clone().text());
    return reply.json() as Promise<T>;
  };

  const association = await json<{ id: string }>(await call(admin.id, "/associations", "POST", {
    name: "Туршилтын гэрээний СӨХ", taxId: `AG${key.slice(0, 8)}`, phone: "99112233", address: "Дархан",
  }), 201);
  const household = await json<{ id: string }>(await call(admin.id, `/associations/${association.id}/households`, "POST", {
    building: "89Б байр", entrance: "1", unitNumber: "45", residentName: "Энх", monthlyFee: 35000,
  }), 201);
  const building = await prisma.sohBuilding.findFirstOrThrow({ where: { associationId: association.id } });
  await prisma.sohHousehold.update({ where: { id: household.id }, data: { residentUserId: owner.id, residentLinkedAt: new Date() } });
  const manage = `/associations/${association.id}/buildings/${building.id}/agreements`;
  const ownerDraft = { householdId: household.id, expectedUserId: owner.id, role: "OWNER", templateVersion: "1.0" };
  const tenantDraft = { ...ownerDraft, expectedUserId: tenant.id, role: "TENANT", identifier: tenant.email };

  assert.equal((await call(stranger.id, manage)).status, 404);
  assert.equal((await call(stranger.id, manage, "POST", ownerDraft)).status, 404);
  assert.equal((await call(admin.id, manage, "POST", { ...ownerDraft, templateVersion: "past" })).status, 409);
  assert.equal((await call(admin.id, manage, "POST", { ...tenantDraft, expectedUserId: stranger.id })).status, 409);
  assert.equal((await call(admin.id, manage, "POST", { ...ownerDraft, expectedUserId: tenant.id })).status, 409);
  const issued = await Promise.all([
    call(admin.id, manage, "POST", ownerDraft),
    call(admin.id, manage, "POST", ownerDraft),
  ]);
  assert.deepEqual(issued.map((response) => response.status).sort(), [200, 201]);
  const [first, retry] = await Promise.all(issued.map((response) => json<{ agreement: Agreement }>(response, response.status)));
  assert.equal(first.agreement.id, retry.agreement.id);
  assert.match(first.agreement.content, /89Б байр · 1 орц · 45 тоот/);
  assert.doesNotMatch(first.agreement.content, /байр байр/);
  assert.equal((await call(admin.id, manage, "POST", { ...ownerDraft, role: "RESIDENT" })).status, 409);
  const renter = await json<{ agreement: Agreement }>(await call(admin.id, manage, "POST", tenantDraft), 201);
  const buildingPath = `/associations/${association.id}/buildings/${building.id}`;
  const locationPath = `/associations/${association.id}/households/${household.id}/location`;
  const location = { buildingId: building.id, entrance: "1", unitNumber: "45", floor: -1 };
  const buildingDetails = { name: "89В байр", address: "Дархан", floors: 5, entranceCount: 1 };
  assert.equal((await call(stranger.id, buildingPath, "PATCH", buildingDetails)).status, 404);
  assert.equal((await call(stranger.id, locationPath, "PATCH", location)).status, 404);
  assert.equal((await call(admin.id, buildingPath, "PATCH", buildingDetails)).status, 409);
  assert.equal((await call(admin.id, locationPath, "PATCH", { ...location, unitNumber: "46" })).status, 409);
  await json(await call(admin.id, locationPath, "PATCH", location));
  const list = await json<{ agreements: Agreement[]; templates: unknown[] }>(await call(admin.id, `${manage}?householdId=${household.id}`));
  assert.equal(list.templates.length, 3);
  assert.deepEqual(new Set(list.agreements.map((agreement) => agreement.id)), new Set([first.agreement.id, renter.agreement.id]));
  const expectOnly = async (userId: string, id?: string, embedded?: string) => {
    const result = await json<{ agreements: Agreement[] }>(await call(userId, "/agreements", "GET", undefined, embedded));
    assert.deepEqual(result.agreements.map((item) => item.id), id ? [id] : []);
    return result.agreements[0];
  };
  await expectOnly(stranger.id);
  await expectOnly(owner.id, first.agreement.id);
  await expectOnly(tenant.id, renter.agreement.id);

  await prisma.sohEmailVerification.update({ where: { userId: tenant.id }, data: { verifiedAt: null } });
  const unverified = await json<{ agreements: Agreement[]; emailVerified: boolean }>(
    await call(tenant.id, "/agreements"),
  );
  assert.equal(unverified.emailVerified, false);
  assert.deepEqual(unverified.agreements.map(({ id }) => id), [renter.agreement.id]);
  const renterConsent = { accepted: true, contentHash: renter.agreement.contentHash };
  assert.equal((await call(tenant.id, `/agreements/${renter.agreement.id}/accept`, "POST", renterConsent)).status, 403);
  await prisma.sohEmailVerification.update({ where: { userId: tenant.id }, data: { verifiedAt: new Date() } });
  const resident = await json<{ households: unknown[] }>(await call(tenant.id, "/resident"));
  assert.deepEqual(resident.households, []);
  const session = await prisma.userSession.create({ data: { userId: owner.id, refreshHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000) } });
  const embedded = createSohWebSession(owner.id, session.id);
  await expectOnly(owner.id, first.agreement.id, embedded);
  assert.equal((await call(owner.id, manage, "GET", undefined, embedded)).status, 403);

  const acceptPath = `/agreements/${first.agreement.id}/accept`;
  const consent = { accepted: true, contentHash: first.agreement.contentHash };
  assert.equal((await call(tenant.id, acceptPath, "POST", consent)).status, 404);
  assert.equal((await call(owner.id, acceptPath, "POST", { ...consent, accepted: false })).status, 400);
  assert.equal((await call(owner.id, acceptPath, "POST", { ...consent, contentHash: "0".repeat(64) })).status, 409);
  const accepted = await json<{ agreement: Agreement }>(await call(owner.id, acceptPath, "POST", consent, embedded));
  assert.equal(accepted.agreement.status, "ACCEPTED");
  assert.ok(accepted.agreement.acceptedAt);
  assert.equal(accepted.agreement.content, first.agreement.content);
  const repeated = await json<{ agreement: Agreement }>(await call(owner.id, acceptPath, "POST", consent));
  assert.equal(repeated.agreement.acceptedAt, accepted.agreement.acceptedAt);
  assert.equal((await call(admin.id, `${manage}/${first.agreement.id}/revoke`, "POST")).status, 409);
  assert.equal((await call(admin.id, `/associations/${association.id}/households/${household.id}`, "DELETE")).status, 409);
  await prisma.sohHousehold.update({ where: { id: household.id }, data: { residentUserId: null, archivedAt: new Date() } });
  assert.equal((await expectOnly(owner.id, first.agreement.id)).acceptedAt, accepted.agreement.acceptedAt);
  assert.equal((await call(tenant.id, `/agreements/${renter.agreement.id}/accept`, "POST", {
    accepted: true, contentHash: renter.agreement.contentHash,
  })).status, 409);
  const revoked = await json<{ agreement: Agreement }>(await call(admin.id, `${manage}/${renter.agreement.id}/revoke`, "POST"));
  assert.equal(revoked.agreement.status, "REVOKED");

  const originalCharge = await prisma.sohCharge.create({
    data: { householdId: household.id, period: "2026-11", amount: 35000, dueAt: new Date(), remindAt: new Date() },
  });
  await json(await call(admin.id, buildingPath, "PATCH", buildingDetails));
  const renamed = await prisma.sohHousehold.findUniqueOrThrow({ where: { id: household.id } });
  assert.equal(renamed.building, buildingDetails.name);
  assert.equal(renamed.floor, -1);
  const other = await json<{ id: string }>(await call(admin.id, `/associations/${association.id}/buildings`, "POST", {
    name: "Нөгөө байр", entrance: "1", firstUnit: 45, unitCount: 1, monthlyFee: 0,
  }), 201);
  assert.equal((await call(admin.id, locationPath, "PATCH", { ...location, buildingId: other.id })).status, 409);
  await json(await call(admin.id, locationPath, "PATCH", { ...location, buildingId: other.id, unitNumber: "46", floor: "" }));
  const moved = await prisma.sohHousehold.findUniqueOrThrow({ where: { id: household.id } });
  assert.equal(moved.unitNumber, "46");
  assert.equal(moved.floor, null);
  assert.ok(moved.archivedAt);
  assert.equal((await prisma.sohCharge.findUniqueOrThrow({ where: { id: originalCharge.id } })).householdId, household.id);
  const movedAgreements = await json<{ agreements: Agreement[] }>(await call(admin.id,
    `/associations/${association.id}/buildings/${other.id}/agreements?householdId=${household.id}`,
  ));
  assert.equal(movedAgreements.agreements.find((agreement) => agreement.id === accepted.agreement.id)?.content, accepted.agreement.content);
});
