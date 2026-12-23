import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prisma } from "@mgl/database";
import { requestPeers } from "./request-peers";

const safe = (() => {
  try {
    const url = new URL(process.env.SCHEDULE_TEST_DATABASE_URL ?? "");
    return (
      url.hostname === "localhost" &&
      url.pathname.endsWith("_test") &&
      process.env.DATABASE_URL === process.env.SCHEDULE_TEST_DATABASE_URL
    );
  } catch {
    return false;
  }
})();

test(
  "peer directory pages people and retains all five authorized companies, including company search",
  { skip: !safe },
  async () => {
    const actor = randomUUID(),
      people = Array.from({ length: 31 }, () => randomUUID()).sort();
    const companies = Array.from({ length: 5 }, () => randomUUID()),
      group = randomUUID();
    try {
      await prisma.user.createMany({
        data: [actor, ...people].map((id) => ({
          id,
          email: `${id}@peer-test.invalid`,
          passwordHash: "unused",
        })),
      });
      await prisma.organization.createMany({
        data: companies.map((id, i) => ({
          id,
          slug: `peer-${id}`,
          name: `Picker company ${i}`,
          taxId: randomUUID(),
          status: "ACTIVE",
          businessTasksEnabled: true,
        })),
      });
      await prisma.organizationMember.createMany({
        data: [
          { userId: actor, organizationId: companies[0], role: "STAFF" },
          ...people.map((userId) => ({
            userId,
            organizationId: companies[0],
            role: "STAFF" as const,
            workforceDisplayName: "Бат",
          })),
          ...companies
            .slice(1)
            .map((organizationId) => ({
              userId: people[0],
              organizationId,
              role: "STAFF" as const,
              workforceDisplayName: "Бат",
            })),
        ],
      });
      await prisma.organizationGroup.create({
        data: {
          id: group,
          name: "Picker test",
          ownerId: actor,
          members: {
            create: { userId: actor, role: "OWNER", allCompanies: true },
          },
          companies: {
            create: companies.map((organizationId) => ({
              organizationId,
              sharedPermissions: ["PLANS_VIEW", "EMPLOYEES_VIEW"],
            })),
          },
        },
      });
      const first = await requestPeers(actor, companies[0], "");
      assert.equal(new Set(first.items.map((p) => p.userId)).size, 30);
      assert.equal(first.items.filter((p) => p.userId === people[0]).length, 5);
      assert.equal(first.nextCursor, people[29]);
      const second = await requestPeers(
        actor,
        companies[0],
        "",
        first.nextCursor!,
      );
      assert.deepEqual(
        second.items.map((p) => p.userId),
        [people[30]],
      );
      assert.equal(second.nextCursor, null);
      const search = await requestPeers(
        actor,
        companies[0],
        "Picker company 4",
      );
      assert.deepEqual(
        new Set(search.items.map((p) => p.userId)),
        new Set([people[0]]),
      );
      assert.equal(search.items.length, 5);
      assert.ok(
        search.items
          .filter((p) => p.organizationId !== companies[0])
          .every((p) => p.groupId === group),
      );
      await prisma.groupCompany.update({
        where: {
          groupId_organizationId: {
            groupId: group,
            organizationId: companies[4],
          },
        },
        data: { sharedPermissions: [] },
      });
      const revoked = await requestPeers(
        actor,
        companies[0],
        "Picker company 4",
      );
      assert.equal(revoked.items.length, 0);
    } finally {
      await prisma.organizationGroup.deleteMany({ where: { id: group } });
      await prisma.organization.deleteMany({
        where: { id: { in: companies } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: [actor, ...people] } },
      });
      await prisma.$disconnect();
    }
  },
);
