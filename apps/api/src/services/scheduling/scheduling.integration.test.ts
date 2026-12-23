import * as XLSX from "xlsx";
import { workTasksRouter } from "../../routes/workforce/work-tasks.routes";
import { requireAuth } from "../../middleware/auth";
import { sharedTaskContentScope } from "../tasks/privacy";
import { unlink } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import router from "../../routes/business/org-tasks.routes";
import { canReadTaskEvidence } from "../tasks/evidence-access";
import { groupTaskList } from "../organization-groups/task-service";
const safe = (() => {
  try {
    const u = new URL(process.env.SCHEDULE_TEST_DATABASE_URL ?? "");
    return (
      u.hostname === "localhost" &&
      u.pathname.endsWith("_test") &&
      process.env.DATABASE_URL === process.env.SCHEDULE_TEST_DATABASE_URL
    );
  } catch {
    return false;
  }
})();
type Json = Record<string, unknown>;
const obj = (v: unknown) => v as Json;
const list = (v: unknown) => v as Json[];
test(
  "unified schedule: privacy, consent, negotiations, concurrency and result delivery",
  { skip: !safe },
  async (t) => {
    const peerA = randomUUID(),
      a = randomUUID(),
      b = randomUUID(),
      c = randomUUID(),
      owner = randomUUID(),
      orgA = randomUUID(),
      orgB = randomUUID(),
      orgC = randomUUID(),
      group = randomUUID();
    const app = express();
    app.use(express.json(), router);
    app.use("/workforce", requireAuth, workTasksRouter);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (
      path: string,
      actor: string,
      method = "GET",
      body?: unknown,
      selectedOrg?: string,
    ) => {
      const r = await fetch(root + path, {
        method,
        headers: {
          Authorization: `Bearer ${jwt.sign({ userId: actor, role: "USER", organizationId: selectedOrg }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
          "Content-Type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: r.status, data: (await r.json()) as unknown };
    };
    const time = (hour: number) =>
      `2027-01-05T${hour.toString().padStart(2, "0")}:00:00.000Z`;
    const interval = (hour: number) => [
      { startAt: time(hour), endAt: time(hour + 1) },
    ];
    const create = (
      actor: string,
      org: string,
      visibility: string,
      hour: number,
      blocksTime = true,
    ) =>
      call("/org/schedule/plans", actor, "POST", {
        organizationId: org,
        clientRequestId: randomUUID(),
        title:
          visibility === "PRIVATE" ? "SECRET personal title" : "Public plan",
        description:
          visibility === "PRIVATE" ? "SECRET description" : "Public brief",
        priority: "NORMAL",
        dueAt: time(22),
        plannedStartAt: time(8),
        visibility,
        blocksTime,
        slots: interval(hour),
        subTasks: [],
      });
    const cal = (
      actor: string,
      own: string,
      target = own,
      g = target === own ? "" : `&groupId=${group}`,
    ) =>
      call(
        `/org/schedule?organizationId=${own}&targetOrganizationId=${target}${g}&from=2027-01-05T00:00:00Z&to=2027-01-06T00:00:00Z`,
        actor,
      );
    const requestInput = (hour: number) => ({
      organizationId: orgA,
      recipientOrganizationId: orgB,
      groupId: group,
      recipientId: b,
      clientRequestId: randomUUID(),
      title: "Design request",
      description: "Only request parties",
      requestedDueAt: time(22),
      slots: interval(hour),
      materialUrls: ["https://example.com/brief"],
    });
    let resultFilename = "";
    let privateTask = "",
      requestId = "",
      confirmedTask = "";
    try {
      await prisma.user.createMany({
        data: [a, b, c, owner, peerA].map((id) => ({
          id,
          email: `${id}@schedule-test.invalid`,
          passwordHash: "unused",
        })),
      });
      for (const id of [orgA, orgB, orgC])
        await prisma.organization.create({
          data: {
            id,
            slug: `schedule-${id}`,
            name: id,
            taxId: randomUUID(),
            status: "ACTIVE",
            businessTasksEnabled: true,
          },
        });
      await prisma.organizationMember.createMany({
        data: [
          { userId: a, organizationId: orgA, role: "STAFF" },
          {
            userId: peerA,
            organizationId: orgA,
            role: "STAFF",
            workforceDisplayName: "Саруул",
          },
          { userId: b, organizationId: orgB, role: "STAFF" },
          { userId: c, organizationId: orgB, role: "STAFF" },
          { userId: owner, organizationId: orgB, role: "OWNER" },
        ],
      });
      await prisma.organizationGroup.create({
        data: {
          id: group,
          name: "Consenting group",
          ownerId: a,
          members: { create: { userId: a, role: "OWNER", allCompanies: true } },
          companies: {
            create: [orgA, orgB].map((organizationId) => ({
              organizationId,
              sharedPermissions: [
                "PLANS_VIEW",
                "EMPLOYEES_VIEW",
                "ATTENDANCE_VIEW",
              ],
            })),
          },
        },
      });
      await t.test(
        "default migration never publishes legacy plans",
        async () => {
          const legacy = await prisma.organizationTask.create({
            data: {
              organizationId: orgB,
              createdById: b,
              title: "LEGACY hidden",
              dueAt: time(15),
              assignees: { create: { userId: b } },
            },
          });
          assert.equal(legacy.calendarVisibility, "LEGACY");
          const data = JSON.stringify((await cal(c, orgB)).data);
          assert.ok(!data.includes("LEGACY hidden"));
        },
      );
      await t.test(
        "self plan appears immediately; private content stays private including owner access",
        async () => {
          assert.equal((await create(b, orgB, "ORGANIZATION", 9)).status, 201);
          const result = await create(b, orgB, "PRIVATE", 10);
          assert.equal(result.status, 201);
          privateTask = String(list(result.data)[0].id);
          const peer = JSON.stringify((await cal(c, orgB)).data);
          assert.ok(peer.includes("Public plan"));
          assert.ok(peer.includes("Завгүй"));
          assert.ok(!peer.includes("SECRET"));
          const manager = JSON.stringify(
            (await call(`/org/tasks?organizationId=${orgB}&scope=all`, owner))
              .data,
          );
          assert.ok(!manager.includes("SECRET personal title"));
          assert.equal(
            (
              await call(
                `/org/schedule/tasks/${privateTask}?organizationId=${orgB}`,
                owner,
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await call(`/org/tasks/${privateTask}/comments`, owner, "POST", {
                body: "leak?",
              })
            ).status,
            403,
          );
          assert.equal(
            (await call(`/org/tasks/${privateTask}`, owner, "DELETE")).status,
            403,
          );
          const a1 = await prisma.organizationTaskAssignee.findFirstOrThrow({
            where: { taskId: privateTask },
          });
          await prisma.organizationTaskEvidenceImage.create({
            data: {
              assigneeId: a1.id,
              url: "/api/org/tasks/evidence/uploads/schedule-private.png",
              originalName: "secret.png",
              sortOrder: 0,
            },
          });
          assert.equal(
            await canReadTaskEvidence(owner, "schedule-private.png"),
            false,
          );
          assert.equal(
            await canReadTaskEvidence(b, "schedule-private.png"),
            true,
          );
        },
      );
      await t.test(
        "group calendar aggregates permitted companies and preserves employee company identity",
        async () => {
          await prisma.organizationMember.create({
            data: { userId: c, organizationId: orgA, role: "STAFF" },
          });
          assert.equal((await create(a, orgA, "ORGANIZATION", 7)).status, 201);
          const url = `/org/schedule/group?organizationId=${orgA}&groupId=${group}&from=2027-01-05T00:00:00Z&to=2027-01-06T00:00:00Z`;
          const result = await call(url, a);
          assert.equal(result.status, 200);
          const data = obj(result.data),
            employees = list(data.employees);
          assert.deepEqual(
            list(data.companies)
              .map((c) => c.organizationId)
              .sort(),
            [orgA, orgB].sort(),
          );
          assert.deepEqual(
            employees
              .filter((p) => p.userId === c)
              .map((p) => p.organizationId)
              .sort(),
            [orgA, orgB].sort(),
          );
          assert.ok(
            employees.some((p) => p.userId === a && p.organizationId === orgA),
          );
          assert.ok(
            employees.some((p) => p.userId === b && p.organizationId === orgB),
          );
          assert.ok(!JSON.stringify(data).includes("SECRET"));
          assert.equal((await call(url, c)).status, 403);
          await prisma.groupCompany.update({
            where: {
              groupId_organizationId: { groupId: group, organizationId: orgB },
            },
            data: { sharedPermissions: ["PLANS_VIEW"] },
          });
          const revoked = await call(url, a);
          assert.equal(revoked.status, 200);
          assert.ok(
            list(obj(revoked.data).employees).every(
              (p) => p.organizationId === orgA,
            ),
          );
          await prisma.groupCompany.update({
            where: {
              groupId_organizationId: { groupId: group, organizationId: orgB },
            },
            data: {
              sharedPermissions: [
                "PLANS_VIEW",
                "EMPLOYEES_VIEW",
                "ATTENDANCE_VIEW",
              ],
            },
          });
          await prisma.groupMember.update({
            where: { groupId_userId: { groupId: group, userId: a } },
            data: { revokedAt: new Date() },
          });
          assert.equal((await call(url, a)).status, 403);
          await prisma.groupMember.update({
            where: { groupId_userId: { groupId: group, userId: a } },
            data: { revokedAt: null },
          });
        },
      );
      await t.test(
        "workforce reports, exports, evidence and broad reminder scopes exclude private content",
        async () => {
          await prisma.workforcePolicy.create({
            data: { organizationId: orgB, features: { reports: true } },
          });
          const report = await call(
            `/workforce/work-tasks?organizationId=${orgB}&from=2027-01-01&to=2027-01-10`,
            owner,
          );
          assert.equal(report.status, 200);
          assert.ok(!JSON.stringify(report.data).includes("SECRET"));
          const exported = await fetch(
            `${root}/workforce/work-tasks/export?organizationId=${orgB}&from=2027-01-01&to=2027-01-10`,
            {
              headers: {
                Authorization: `Bearer ${jwt.sign({ userId: owner, role: "USER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
              },
            },
          );
          assert.equal(exported.status, 200);
          const workbook = XLSX.read(
            Buffer.from(await exported.arrayBuffer()),
            { type: "buffer" },
          );
          assert.ok(
            !JSON.stringify(
              XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]]),
            ).includes("SECRET"),
          );

          const evidence =
            await prisma.organizationTaskEvidenceImage.findFirstOrThrow({
              where: { assignee: { taskId: privateTask } },
            });
          assert.equal(
            (
              await call(
                `/workforce/work-tasks/evidence/${evidence.id}?organizationId=${orgB}`,
                owner,
              )
            ).status,
            404,
          );
          const broadcast = await prisma.organizationTask.findMany({
            where: { organizationId: orgB, ...sharedTaskContentScope },
          });
          assert.ok(!broadcast.some((t) => t.id === privateTask));
        },
      );
      await t.test(
        "old edit payload preserves privacy and working slots; explicit slot edits detect conflicts",
        async () => {
          const task = await prisma.organizationTask.findFirstOrThrow({
            where: { organizationId: orgB, title: "Public plan" },
          });
          const base = {
            title: task.title,
            description: "",
            priority: "NORMAL",
            dueAt: time(22),
            plannedStartAt: time(8),
            updatedAt: task.updatedAt.toISOString(),
          };
          assert.equal(
            (
              await call(`/org/tasks/${task.id}/plan`, b, "PATCH", {
                ...base,
                workingSlots: interval(10),
                blocksTime: true,
              })
            ).status,
            409,
          );
          assert.equal(
            (
              await call(`/org/tasks/${task.id}/plan`, b, "PATCH", {
                ...base,
                workingSlots: interval(8),
                blocksTime: true,
              })
            ).status,
            200,
          );
          const changed = await prisma.organizationTask.findUniqueOrThrow({
            where: { id: task.id },
          });
          assert.equal(
            (
              await call(`/org/tasks/${task.id}/plan`, b, "PATCH", {
                ...base,
                updatedAt: changed.updatedAt.toISOString(),
              })
            ).status,
            200,
          );
          assert.equal(
            (
              await prisma.taskWorkingSlot.findFirstOrThrow({
                where: { taskId: task.id },
              })
            ).startAt.toISOString(),
            time(8),
          );
          assert.equal(
            (
              await prisma.organizationTask.findUniqueOrThrow({
                where: { id: task.id },
              })
            ).calendarVisibility,
            "ORGANIZATION",
          );
        },
      );
      await t.test(
        "a long plan remains visible without reserving every hour until deadline",
        async () => {
          const result = await call("/org/schedule/plans", c, "POST", {
            organizationId: orgB,
            clientRequestId: randomUUID(),
            title: "Untimed month plan",
            description: "",
            priority: "NORMAL",
            dueAt: "2027-01-31T10:00:00Z",
            plannedStartAt: "2027-01-01T01:00:00Z",
            visibility: "ORGANIZATION",
            blocksTime: false,
            slots: [],
            subTasks: [],
          });
          assert.equal(result.status, 201);
          const people = list(obj((await cal(b, orgB)).data).employees);
          const event = list(people.find((p) => p.userId === c)!.events).find(
            (e) => e.title === "Untimed month plan",
          );
          assert.ok(event);
          assert.equal(event.busy, false);
          assert.equal(event.startAt, null);
          assert.equal(event.plannedStartAt, "2027-01-01T01:00:00.000Z");
        },
      );
      await t.test(
        "view permission permits requesting but never direct assignment or unrelated company access",
        async () => {
          assert.equal((await cal(a, orgA, orgB)).status, 200);
          assert.equal((await cal(a, orgA, orgC)).status, 403);
          assert.equal(
            (
              await call("/org/tasks", a, "POST", {
                organizationId: orgB,
                title: "Force",
                dueAt: time(20),
                assigneeIds: [b],
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await call("/org/schedule/requests", a, "POST", {
                ...requestInput(12),
                recipientOrganizationId: orgC,
                recipientId: c,
              })
            ).status,
            403,
          );
        },
      );
      await t.test(
        "ordinary staff in two sharing companies can request work in both directions; only acceptance books the recipient calendar",
        async () => {
          const directory = (user: string, own: string) =>
            call("/org/schedule/peers?organizationId=" + own, user);
          const first = await directory(peerA, orgA);
          const other = await directory(b, orgB);
          assert.equal(first.status, 200);
          assert.ok(
            list(obj(first.data).items).some(
              (p) =>
                p.userId === b &&
                p.organizationId === orgB &&
                p.groupId === group,
            ),
          );
          assert.ok(
            list(obj(other.data).items).some(
              (p) => p.userId === peerA && p.name === "Саруул",
            ),
          );
          assert.equal(
            (
              await call(
                "/org/schedule/peers?organizationId=" + orgA,
                peerA,
                "GET",
                undefined,
                orgB,
              )
            ).status,
            403,
          );
          assert.equal((await cal(peerA, orgA, orgB)).status, 403);
          for (const [sender, home, receiver, target] of [
            [peerA, orgA, b, orgB],
            [b, orgB, peerA, orgA],
          ]) {
            const title = "Peer work " + sender;
            const body = {
              ...requestInput(2),
              title,
              organizationId: home,
              recipientOrganizationId: target,
              recipientId: receiver,
            };
            const res = await call(
              "/org/schedule/requests",
              sender,
              "POST",
              body,
              home,
            );
            assert.equal(res.status, 201);
            const request = obj(res.data);
            assert.equal(request.status, "PENDING");
            assert.equal(request.taskId, null);
            const pending = obj((await cal(receiver, target)).data);
            assert.equal(pending.incomingPendingCount, 1);
            assert.ok(!JSON.stringify(pending.employees).includes(title));
            const inbox = await call(
              "/org/schedule/requests?organizationId=" + target,
              receiver,
            );
            assert.ok(
              list(obj(inbox.data).requests).some(
                (r) => r.id === request.id && r.status === "PENDING" && !r.task,
              ),
            );
            const endpoint = "/org/schedule/requests/" + request.id;
            const accept = {
              action: "ACCEPT",
              version: 0,
              organizationId: target,
            };
            const decisions = await Promise.all([
              call(endpoint, receiver, "PATCH", accept, target),
              call(endpoint, receiver, "PATCH", accept, target),
            ]);
            assert.deepEqual(decisions.map((r) => r.status).sort(), [200, 409]);
            const booked = obj((await cal(receiver, target)).data);
            assert.equal(booked.incomingPendingCount, 0);
            const employee = list(booked.employees).find(
              (p) => p.userId === receiver,
            )!;
            const events = list(employee.events).filter(
              (e) => e.title === title,
            );
            assert.deepEqual(
              events.map((e) => [e.startAt, e.endAt]),
              [[time(2), time(3)]],
            );
            assert.equal(
              (
                await call(endpoint, sender, "PATCH", {
                  action: "CANCEL",
                  version: 1,
                  organizationId: home,
                })
              ).status,
              200,
            );
          }
          await prisma.groupCompany.update({
            where: {
              groupId_organizationId: { groupId: group, organizationId: orgA },
            },
            data: { sharedPermissions: ["PLANS_VIEW"] },
          });
          const limited = await directory(peerA, orgA);
          assert.ok(
            !list(obj(limited.data).items).some(
              (p) => p.organizationId === orgB,
            ),
          );
          assert.equal(
            (
              await call(
                "/org/schedule/requests",
                peerA,
                "POST",
                requestInput(3),
              )
            ).status,
            403,
          );
          await prisma.groupCompany.update({
            where: {
              groupId_organizationId: { groupId: group, organizationId: orgA },
            },
            data: {
              sharedPermissions: [
                "PLANS_VIEW",
                "EMPLOYEES_VIEW",
                "ATTENDANCE_VIEW",
              ],
            },
          });
        },
      );
      await t.test(
        "recipient schedules an untimed request only when accepting",
        async () => {
          const {
            requestedDueAt: _due,
            slots: _slots,
            ...input
          } = requestInput(4);
          input.title = "Recipient scheduled request";
          const first = await call("/org/schedule/requests", a, "POST", input);
          assert.equal(first.status, 201);
          const id = String(obj(first.data).id);
          assert.equal(obj(first.data).requestedDueAt, null);
          assert.equal(obj(first.data).proposedDueAt, null);
          assert.deepEqual(obj(first.data).proposedSlots, []);
          assert.equal(
            (await call("/org/schedule/requests", a, "POST", input)).status,
            200,
          );
          const accept = (
            actor: string,
            organizationId: string,
            extra: Json = {},
          ) =>
            call(`/org/schedule/requests/${id}`, actor, "PATCH", {
              organizationId,
              version: 0,
              action: "ACCEPT",
              ...extra,
            });
          assert.equal(
            (await accept(a, orgA, { slots: interval(4), dueAt: time(5) }))
              .status,
            409,
          );
          assert.equal((await accept(b, orgB)).status, 400);
          const unchanged = await prisma.scheduleRequest.findUniqueOrThrow({
            where: { id },
          });
          assert.equal(unchanged.status, "PENDING");
          assert.equal(unchanged.taskId, null);
          assert.equal(unchanged.version, 0);
          const accepted = await accept(b, orgB, {
            slots: interval(4),
            dueAt: time(5),
          });
          assert.equal(accepted.status, 200);
          const row = await prisma.scheduleRequest.findUniqueOrThrow({
            where: { id },
          });
          assert.equal(row.requestedDueAt, null);
          assert.equal(row.status, "CONFIRMED");
          assert.equal(row.agreedDueAt?.toISOString(), time(5));
          assert.equal(row.proposedById, b);
          const working = await prisma.taskWorkingSlot.findMany({
            where: { taskId: row.taskId! },
          });
          assert.equal(working.length, 1);
          assert.equal(working[0].userId, b);
          assert.equal(working[0].startAt.toISOString(), time(4));
          assert.equal(working[0].endAt.toISOString(), time(5));
          // Keep this scenario from affecting the later calendar/conflict assertions.
          await prisma.scheduleRequest.delete({ where: { id } });
          await prisma.organizationTask.delete({ where: { id: row.taskId! } });
        },
      );
      await t.test(
        "pending requests do not create tasks or busy time; retries are idempotent",
        async () => {
          const input = requestInput(12),
            first = await call("/org/schedule/requests", a, "POST", input);
          assert.equal(first.status, 201);
          requestId = String(obj(first.data).id);
          assert.equal(
            (await call("/org/schedule/requests", a, "POST", input)).status,
            200,
          );
          assert.equal(
            (
              await call("/org/schedule/requests", a, "POST", {
                ...input,
                title: "different",
              })
            ).status,
            409,
          );
          assert.equal(
            await prisma.organizationTask.count({
              where: { title: "Design request" },
            }),
            0,
          );
        },
      );
      await t.test(
        "only recipient proposes, requester approves, and acceptance is atomic",
        async () => {
          assert.equal(
            (
              await call(`/org/schedule/requests/${requestId}`, a, "PATCH", {
                organizationId: orgA,
                version: 0,
                action: "ACCEPT",
              })
            ).status,
            409,
          );
          const proposed = await call(
            `/org/schedule/requests/${requestId}`,
            b,
            "PATCH",
            {
              organizationId: orgB,
              version: 0,
              action: "PROPOSE",
              dueAt: time(21),
              slots: interval(13),
            },
          );
          assert.equal(proposed.status, 200);
          assert.equal(obj(proposed.data).status, "PROPOSED");
          assert.equal(
            (
              await call(`/org/schedule/requests/${requestId}`, b, "PATCH", {
                organizationId: orgB,
                version: 1,
                action: "APPROVE",
              })
            ).status,
            409,
          );
          const results = await Promise.all(
            [1, 2].map(() =>
              call(`/org/schedule/requests/${requestId}`, a, "PATCH", {
                organizationId: orgA,
                version: 1,
                action: "APPROVE",
              }),
            ),
          );
          assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
          confirmedTask = String(
            obj(results.find((r) => r.status === 200)!.data).taskId,
          );
          assert.equal(
            await prisma.organizationTask.count({
              where: { title: "Design request" },
            }),
            1,
          );
          const row = await prisma.scheduleRequest.findUniqueOrThrow({
            where: { id: requestId },
          });
          assert.equal(row.requestedDueAt?.toISOString(), time(22));
          assert.equal(row.agreedDueAt?.toISOString(), time(21));
        },
      );
      await t.test(
        "other parties see only busy; requester sees only their request result",
        async () => {
          const peer = JSON.stringify((await cal(c, orgB)).data);
          assert.ok(!peer.includes("Design request"));
          const inbox = await call(
            `/org/schedule/requests?organizationId=${orgA}`,
            a,
          );
          assert.ok(JSON.stringify(inbox.data).includes("Design request"));
          assert.ok(!JSON.stringify(inbox.data).includes("SECRET"));
          const otherInbox = await call(
            `/org/schedule/requests?organizationId=${orgB}`,
            c,
          );
          assert.equal(list(obj(otherInbox.data).requests).length, 0);
          const groupList = await groupTaskList({
            userId: a,
            groupId: group,
            organizationId: orgB,
          });
          assert.ok(!JSON.stringify(groupList).includes("SECRET"));
          assert.ok(!JSON.stringify(groupList).includes("Design request"));
        },
      );
      await t.test(
        "overlapping confirmation conflicts, adjacent time works, and deadline does not reserve the entire range",
        async () => {
          const overlap = await call(
            "/org/schedule/requests",
            a,
            "POST",
            requestInput(13),
          );
          assert.equal(overlap.status, 201);
          assert.equal(
            (
              await call(
                `/org/schedule/requests/${obj(overlap.data).id}`,
                b,
                "PATCH",
                { organizationId: orgB, version: 0, action: "ACCEPT" },
              )
            ).status,
            409,
          );
          const adjacent = await call(
            "/org/schedule/requests",
            a,
            "POST",
            requestInput(14),
          );
          assert.equal(
            (
              await call(
                `/org/schedule/requests/${obj(adjacent.data).id}`,
                b,
                "PATCH",
                { organizationId: orgB, version: 0, action: "ACCEPT" },
              )
            ).status,
            200,
          );
        },
      );
      await t.test(
        "proposed changes preserve old reservations until agreed and cancellation releases time",
        async () => {
          assert.equal(
            (
              await call(`/org/schedule/requests/${requestId}`, b, "PATCH", {
                organizationId: orgB,
                version: 2,
                action: "PROPOSE",
                dueAt: time(21),
                slots: interval(16),
              })
            ).status,
            200,
          );
          assert.equal(
            (
              await prisma.taskWorkingSlot.findFirstOrThrow({
                where: { taskId: confirmedTask },
              })
            ).startAt.toISOString(),
            time(13),
          );
          assert.equal(
            (
              await call(`/org/schedule/requests/${requestId}`, a, "PATCH", {
                organizationId: orgA,
                version: 3,
                action: "APPROVE",
              })
            ).status,
            200,
          );
          assert.equal(
            (
              await prisma.taskWorkingSlot.findFirstOrThrow({
                where: { taskId: confirmedTask },
              })
            ).startAt.toISOString(),
            time(16),
          );
        },
      );
      await t.test(
        "completion uses existing submission and requester alone accepts the result",
        async () => {
          const assignee =
            await prisma.organizationTaskAssignee.findFirstOrThrow({
              where: { taskId: confirmedTask },
            });
          const form = new FormData();
          form.append(
            "images",
            new Blob(
              [
                Buffer.from(
                  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/vS0AAAAASUVORK5CYII=",
                  "base64",
                ),
              ],
              { type: "image/png" },
            ),
            "schedule-result.png",
          );
          const submitted = await fetch(
            `${root}/org/tasks/${confirmedTask}/submit-completion`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${jwt.sign({ userId: b, role: "USER" }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
              },
              body: form,
            },
          );
          assert.equal(submitted.status, 200);
          const image =
            await prisma.organizationTaskEvidenceImage.findFirstOrThrow({
              where: { assigneeId: assignee.id },
            });
          resultFilename = path.basename(image.url);
          assert.equal(await canReadTaskEvidence(a, resultFilename), true);
          assert.equal(await canReadTaskEvidence(c, resultFilename), false);
          const review = {
            organizationId: orgA,
            performanceStars: 4,
            productivityPercent: 90,
          };
          assert.equal(
            (
              await call(
                `/org/schedule/requests/${requestId}/review`,
                c,
                "POST",
                { ...review, organizationId: orgB },
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await call(
                `/org/tasks/${confirmedTask}/approve`,
                owner,
                "PATCH",
                {
                  assigneeId: assignee.id,
                  performanceStars: 4,
                  productivityPercent: 90,
                },
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await call(
                `/org/schedule/requests/${requestId}/review`,
                a,
                "POST",
                review,
              )
            ).status,
            200,
          );
          assert.equal(
            (
              await prisma.organizationTaskAssignee.findUniqueOrThrow({
                where: { id: assignee.id },
              })
            ).status,
            "DONE",
          );
          assert.equal(
            (
              await call(
                `/org/schedule/requests/${requestId}/review`,
                a,
                "POST",
                review,
              )
            ).status,
            409,
          );
        },
      );
      await t.test(
        "cancellation releases confirmed slots and concurrent distinct requests cannot overlap",
        async () => {
          const input = requestInput(18);
          const first = await call("/org/schedule/requests", a, "POST", input);
          const second = await call("/org/schedule/requests", a, "POST", {
            ...input,
            clientRequestId: randomUUID(),
          });
          const ids = [String(obj(first.data).id), String(obj(second.data).id)];
          const results = await Promise.all(
            ids.map((id) =>
              call(`/org/schedule/requests/${id}`, b, "PATCH", {
                organizationId: orgB,
                version: 0,
                action: "ACCEPT",
              }),
            ),
          );
          assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
          const accepted = obj(results.find((r) => r.status === 200)!.data);
          assert.equal(
            (
              await call(`/org/schedule/requests/${accepted.id}`, a, "PATCH", {
                organizationId: orgA,
                version: 1,
                action: "CANCEL",
              })
            ).status,
            200,
          );
          assert.equal(
            await prisma.taskWorkingSlot.count({
              where: { taskId: String(accepted.taskId) },
            }),
            0,
          );
          const remaining = ids.find((id) => id !== accepted.id)!;
          assert.equal(
            (
              await call(`/org/schedule/requests/${remaining}`, b, "PATCH", {
                organizationId: orgB,
                version: 0,
                action: "ACCEPT",
              })
            ).status,
            200,
          );
        },
      );
      await t.test(
        "private non-blocking plans stay hidden and approved leave blocks confirmation",
        async () => {
          assert.equal(
            (await create(b, orgB, "PRIVATE", 11, false)).status,
            201,
          );
          const peers = list(obj((await cal(c, orgB)).data).employees);
          const events = list(peers.find((p) => p.userId === b)!.events);
          assert.ok(!events.some((e) => e.startAt === time(11)));
          await prisma.workforceRequest.create({
            data: {
              organizationId: orgB,
              userId: b,
              kind: "LEAVE",
              state: "APPROVED",
              from: new Date(time(19)),
              to: new Date(time(20)),
              note: "PRIVATE leave reason",
            },
          });
          const req = await call(
            "/org/schedule/requests",
            a,
            "POST",
            requestInput(19),
          );
          assert.equal(
            (
              await call(
                `/org/schedule/requests/${obj(req.data).id}`,
                b,
                "PATCH",
                { organizationId: orgB, version: 0, action: "ACCEPT" },
              )
            ).status,
            409,
          );
          assert.ok(
            !JSON.stringify((await cal(a, orgA, orgB)).data).includes(
              "PRIVATE leave reason",
            ),
          );
        },
      );
      await t.test(
        "revoking consent immediately removes schedules and request evidence",
        async () => {
          await prisma.groupCompany.update({
            where: {
              groupId_organizationId: { groupId: group, organizationId: orgB },
            },
            data: { sharedPermissions: [] },
          });
          assert.equal((await cal(a, orgA, orgB)).status, 403);
          assert.equal(await canReadTaskEvidence(a, resultFilename), false);
          const inbox = await call(
            `/org/schedule/requests?organizationId=${orgA}`,
            a,
          );
          assert.equal(
            list(obj(inbox.data).requests).find((r) => r.id === requestId)
              ?.task,
            null,
          );
        },
      );
    } finally {
      if (resultFilename)
        await unlink(
          path.resolve(
            __dirname,
            "../../../uploads/task-evidence",
            resultFilename,
          ),
        );
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
      await prisma.scheduleRequest.deleteMany({
        where: { requesterOrganizationId: { in: [orgA, orgB] } },
      });
      await prisma.organizationTask.deleteMany({
        where: { organizationId: { in: [orgA, orgB, orgC] } },
      });
      await prisma.organizationGroup.delete({ where: { id: group } });
      await prisma.organization.deleteMany({
        where: { id: { in: [orgA, orgB, orgC] } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: [a, b, c, owner, peerA] } },
      });
      await prisma.$disconnect();
    }
  },
);
