import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import router from "./org-join.routes";

const url = process.env.JOIN_REQUEST_TEST_DATABASE_URL;
const localDatabase = url && url === process.env.DATABASE_URL &&
  new URL(url).hostname === "localhost" && new URL(url).pathname.endsWith("_test");

test("applicants and employers decide only the current job application", { skip: !localDatabase }, async (t) => {
  const owner = randomUUID(), applicant = randomUUID(), coworker = randomUUID();
  const org = randomUUID(), pendingOrg = randomUUID();
  const app = express();
  app.use(express.json(), router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/org/join-request`;
  const call = (userId: string, method: string, path: string, body?: object) =>
    fetch(base + path, {
      method,
      headers: {
        authorization: `Bearer ${jwt.sign({ userId, role: "USER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
        "content-type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
  const apply = async () => {
    const response = await call(applicant, "POST", "", { organizationId: org });
    assert.equal(response.status, 201);
    return ((await response.json()) as { id: string }).id;
  };
  const remove = (actor: string, id: string, status: "PENDING" | "REJECTED") =>
    call(actor, "DELETE", `/${id}?status=${status}`);
  const decide = (actor: string, id: string, action: "approve" | "reject") =>
    call(actor, "PATCH", "/" + id, { action, organizationId: org });
  const incoming = async () => {
    const response = await call(owner, "GET", "/pending?organizationId=" + org);
    assert.equal(response.status, 200);
    return (await response.json()) as { id: string }[];
  };
  const mine = async () => {
    const response = await call(applicant, "GET", "/my");
    assert.equal(response.status, 200);
    return (await response.json()) as { id: string; status: string; canRemove: boolean }[];
  };
  try {
    await prisma.user.createMany({ data: [owner, applicant, coworker].map(id => ({
      id, email: id + "@join-test.invalid", passwordHash: "unused",
    })) });
    for (const id of [org, pendingOrg]) {
      await prisma.organization.create({ data: {
        id, slug: id, name: id, taxId: id, status: id === org ? "ACTIVE" : "PENDING",
      } });
    }
    await prisma.organizationMember.createMany({ data: [
      { userId: owner, organizationId: org, role: "OWNER" },
      { userId: owner, organizationId: pendingOrg, role: "OWNER" },
      { userId: coworker, organizationId: org, role: "STAFF" },
    ] });

    await t.test("withdrawal disappears from both lists and can be retried", async () => {
      const id = await apply();
      assert.equal((await call(applicant, "POST", "", { organizationId: org })).status, 409);
      assert.equal((await decide(coworker, id, "reject")).status, 403);
      assert.equal((await remove(coworker, id, "PENDING")).status, 204);
      assert.equal((await incoming())[0]?.id, id);
      assert.equal((await mine())[0]?.canRemove, true);
      assert.equal((await remove(applicant, id, "PENDING")).status, 204);
      assert.equal((await remove(applicant, id, "PENDING")).status, 204);
      assert.equal((await incoming()).length, 0);
      assert.equal((await mine()).length, 0);
    });
    await t.test("rejection is visible to the applicant and a fresh application has a new ID", async () => {
      const id = await apply();
      assert.equal((await decide(owner, id, "reject")).status, 200);
      assert.equal((await incoming()).length, 0);
      assert.equal((await mine())[0]?.status, "REJECTED");
      assert.equal((await remove(applicant, id, "PENDING")).status, 409);
      const next = await apply();
      assert.notEqual(next, id);
      assert.equal((await decide(owner, id, "approve")).status, 404);
      assert.equal((await remove(applicant, id, "REJECTED")).status, 204);
      assert.equal((await incoming())[0]?.id, next);
      assert.equal((await decide(owner, next, "reject")).status, 200);
      assert.equal((await remove(applicant, next, "REJECTED")).status, 204);
      assert.equal((await mine()).length, 0);
    });
    await t.test("pending company-activation invitations use their separate workflow", async () => {
      const invite = await prisma.orgJoinRequest.create({ data: { userId: applicant, organizationId: pendingOrg } });
      assert.equal((await mine()).find(row => row.id === invite.id)?.canRemove, false);
      assert.equal((await remove(applicant, invite.id, "PENDING")).status, 409);
      assert.equal((await call(owner, "PATCH", "/" + invite.id, { action: "reject", organizationId: pendingOrg })).status, 409);
      assert.deepEqual(await (await call(owner, "GET", "/pending?organizationId=" + pendingOrg)).json(), []);
    });
    await t.test("approval and withdrawal cannot both succeed or undo membership", async () => {
      const id = await apply();
      const [approval, withdrawal] = await Promise.all([
        decide(owner, id, "approve"), remove(applicant, id, "PENDING"),
      ]);
      const member = await prisma.organizationMember.findUnique({
        where: { userId_organizationId: { userId: applicant, organizationId: org } },
      });
      if (approval.status === 200) {
        assert.equal(withdrawal.status, 409);
        assert.ok(member?.isActive);
        assert.equal((await mine()).find(row => row.id === id)?.canRemove, false);
        assert.equal((await remove(applicant, id, "REJECTED")).status, 409);
      } else {
        assert.ok([404, 409].includes(approval.status));
        assert.equal(withdrawal.status, 204);
        assert.equal(member, null);
        const resubmission = await apply();
        assert.equal((await decide(owner, resubmission, "approve")).status, 200);
        assert.equal((await remove(applicant, resubmission, "PENDING")).status, 409);
        assert.equal((await mine()).find(row => row.id === resubmission)?.canRemove, false);
      }
      assert.equal((await incoming()).length, 0);
    });
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await prisma.organization.deleteMany({ where: { id: { in: [org, pendingOrg] } } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, applicant, coworker] } } });
    await prisma.$disconnect();
  }
});
