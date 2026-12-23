import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import { officeRoutes } from "./index";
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
test(
  "office staff access reuses memberships and exposes only own task assignment and evidence",
  { skip: !safe },
  async () => {
    const [owner, admin, staff, peer] = Array.from({ length: 4 }, () =>
      randomUUID(),
    );
    const users = [owner, admin, staff, peer];
    const [orgA, orgB] = [randomUUID(), randomUUID()];
    const orgIds = [orgA, orgB];
    const app = express();
    app.use(express.json(), officeRoutes);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const base = `http://127.0.0.1:${addr.port}/office`;
    const get = (path: string, userId = staff, organizationId = orgA) =>
      fetch(`${base}/${path}`, {
        headers: {
          Authorization: `Bearer ${jwt.sign({ userId, role: "USER", organizationId }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
        },
      });
    try {
      await prisma.user.createMany({
        data: users.map((id) => ({
          id,
          email: `${id}@office.test`,
          passwordHash: "unused",
        })),
      });
      await prisma.organization.createMany({
        data: orgIds.map((id) => ({
          id,
          name: id,
          slug: `office-${id}`,
          taxId: randomUUID(),
          status: "ACTIVE",
          businessTasksEnabled: true,
          businessAttendanceEnabled: false,
        })),
      });
      await prisma.organizationMember.createMany({
        data: [
          ...users.map(
            (userId) =>
              ({
                organizationId: orgA,
                userId,
                role:
                  userId === owner
                    ? "OWNER"
                    : userId === admin
                      ? "ADMIN"
                      : "STAFF",
              }) as const,
          ),
          { organizationId: orgB, userId: staff, role: "STAFF" },
          { organizationId: orgB, userId: owner, role: "OWNER" },
        ],
      });
      const shared = await prisma.organizationTask.create({
        data: {
          organizationId: orgA,
          title: "Shared",
          createdById: owner,
          assignees: {
            create: [staff, peer].map((userId) => ({
              userId,
              evaluationNote:
                userId === peer ? "PRIVATE_PEER_EVALUATION" : null,
              evidenceImages: {
                create: {
                  url: `/api/org/tasks/evidence/uploads/${userId}.jpg`,
                  originalName: "evidence.jpg",
                },
              },
            })),
          },
          subTasks: { create: { title: "First" } },
          comments: { create: { authorId: owner, body: "Shared note" } },
        },
      });
      const other = await prisma.organizationTask.create({
        data: {
          organizationId: orgB,
          title: "Other company",
          createdById: owner,
          assignees: { create: { userId: staff } },
        },
      });
      await prisma.organizationTask.create({
        data: {
          organizationId: orgA,
          title: "Private",
          createdById: peer,
          calendarVisibility: "PRIVATE",
          assignees: { create: { userId: staff } },
        },
      });
      const sessionResponse = await get("session");
      assert.equal(sessionResponse.status, 200);
      const session = (await sessionResponse.json()) as {
        organizations: Array<{
          id: string;
          canManageTasks: boolean;
          canViewFinance: boolean;
          canOpenAttendance: boolean;
        }>;
      };
      assert.equal(session.organizations.length, 2);
      assert.equal(session.organizations[0].canManageTasks, false);
      assert.equal(session.organizations[0].canViewFinance, false);
      assert.equal(session.organizations[0].canOpenAttendance, false);
      const listed = await get(`tasks?organizationId=${orgA}&scope=all`);
      assert.equal(listed.status, 200);
      const raw = await listed.text();
      const items = JSON.parse(raw) as Array<{
        id: string;
        assignees: Array<{ userId: string }>;
      }>;
      assert.deepEqual(
        items.map((t) => t.id),
        [shared.id],
      );
      assert.deepEqual(
        items[0].assignees.map((a) => a.userId),
        [staff],
      );
      assert.equal(raw.includes("PRIVATE_PEER_EVALUATION"), false);
      assert.equal(raw.includes(`${peer}.jpg`), false);
      assert.equal(raw.includes("@office.test"), false);
      assert.equal(
        (await get(`tasks/${other.id}?organizationId=${orgA}&scope=all`))
          .status,
        404,
      );
      assert.equal(
        (await get(`tasks/${other.id}?organizationId=${orgB}`)).status,
        200,
      );
      assert.equal((await get(`members?organizationId=${orgA}`)).status, 403);
      const members = await get(`members?organizationId=${orgA}`, admin);
      assert.equal(members.status, 200);
      const memberData = (await members.json()) as Array<{
        id: string;
        role: string;
      }>;
      assert.deepEqual(
        memberData.map((m) => m.id).sort(),
        [staff, peer].sort(),
      );
      assert.equal(
        (await get(`evidence/${staff}.jpg?organizationId=${orgA}`)).status,
        200,
      );
      assert.equal(
        (await get(`evidence/${peer}.jpg?organizationId=${orgA}`)).status,
        404,
      );
      assert.equal(
        (await get(`evidence/${staff}.jpg?organizationId=${orgB}`)).status,
        404,
      );
      assert.equal(
        (await get(`evidence/${peer}.jpg?organizationId=${orgA}`, owner))
          .status,
        200,
      );
      await prisma.organization.update({
        where: { id: orgA },
        data: { businessTasksEnabled: false },
      });
      const ownerSession = await get("session", owner);
      assert.equal(ownerSession.status, 200);
      const ownerData = (await ownerSession.json()) as {
        organizations: Array<{
          id: string;
          canUseTasks: boolean;
          canManageTasks: boolean;
          canViewFinance: boolean;
        }>;
      };
      const financialCompany = ownerData.organizations.find(
        (o) => o.id === orgA,
      );
      assert.ok(financialCompany);
      assert.equal(financialCompany.canViewFinance, true);
      assert.equal(financialCompany.canUseTasks, false);
      assert.equal(financialCompany.canManageTasks, false);
      assert.equal(
        (await get(`tasks?organizationId=${orgA}`, owner)).status,
        403,
      );
      assert.equal(
        (await get(`members?organizationId=${orgA}`, owner)).status,
        403,
      );
      assert.equal(
        (await get(`evidence/${peer}.jpg?organizationId=${orgA}`, owner))
          .status,
        403,
      );
      assert.equal((await get("session", admin)).status, 403);
      assert.equal((await get(`tasks?organizationId=${orgA}`)).status, 403);
      await prisma.organizationMember.updateMany({
        where: { userId: staff },
        data: { isActive: false },
      });
      assert.equal((await get("session")).status, 403);
      assert.equal((await get(`tasks?organizationId=${orgA}`)).status, 403);
      await prisma.user.update({
        where: { id: owner },
        data: { deletedAt: new Date() },
      });
      assert.equal((await get("session", owner)).status, 403);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await prisma.organizationTask.deleteMany({
        where: { organizationId: { in: orgIds } },
      });
      await prisma.organizationMember.deleteMany({
        where: { organizationId: { in: orgIds } },
      });
      await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      await prisma.$disconnect();
    }
  },
);
