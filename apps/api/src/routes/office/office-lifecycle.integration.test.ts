import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import express from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import { officeRoutes } from "./index";
import taskRoutes from "../business/org-tasks.routes";
import ownerFinanceRoutes from "../business/owner-finance.routes";

const safe = (() => {
  try {
    const url = new URL(process.env.OWNER_FINANCE_TEST_DATABASE_URL ?? "");
    return (
      url.hostname === "localhost" &&
      url.pathname.endsWith("_test") &&
      process.env.DATABASE_URL === process.env.OWNER_FINANCE_TEST_DATABASE_URL
    );
  } catch {
    return false;
  }
})();
type OfficeTask = {
  id: string;
  subTasks: Array<{ id: string; isCompleted: boolean }>;
  assignees: Array<{
    id: string;
    userId: string;
    status: string;
    approvedAt: string | null;
    performanceStars: number | null;
    evidenceImages: Array<{ url: string }>;
  }>;
};

test(
  "Office observes the mobile task lifecycle in the same database records",
  { skip: !safe },
  async () => {
    const [owner, admin, staff, peer] = Array.from({ length: 4 }, () =>
      randomUUID(),
    );
    const users = [owner, admin, staff, peer];
    const [org, other] = [randomUUID(), randomUUID()];
    const app = express();
    app.use(
      "/api",
      express.json(),
      officeRoutes,
      taskRoutes,
      ownerFinanceRoutes,
    );
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}/api`;
    const request = (
      endpoint: string,
      userId = staff,
      method = "GET",
      body?: unknown,
    ) => {
      const form = body instanceof FormData;
      return fetch(base + endpoint, {
        method,
        headers: {
          Authorization: `Bearer ${jwt.sign({ userId, role: "USER", organizationId: org }, process.env.JWT_SECRET || "dev-secret-change-me")}`,
          ...(!form && body !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        },
        ...(body === undefined
          ? {}
          : { body: form ? body : JSON.stringify(body) }),
      });
    };
    const read = async (id: string, userId = staff) => {
      const response = await request(
        `/office/tasks/${id}?organizationId=${org}&scope=all`,
        userId,
      );
      assert.equal(response.status, 200, await response.clone().text());
      return (await response.json()) as OfficeTask;
    };
    const images = () => {
      const form = new FormData();
      form.append(
        "images",
        new Blob(
          [
            Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j12kAAAAASUVORK5CYII=",
              "base64",
            ),
          ],
          { type: "image/png" },
        ),
        "proof.png",
      );
      return form;
    };
    try {
      await prisma.user.createMany({
        data: users.map((id) => ({
          id,
          email: `${id}@office-lifecycle.test`,
          passwordHash: "unused",
        })),
      });
      await prisma.organization.createMany({
        data: [org, other].map((id) => ({
          id,
          name: id,
          slug: `office-${id}`,
          taxId: randomUUID(),
          status: "ACTIVE",
          businessTasksEnabled: true,
        })),
      });
      await prisma.organizationMember.createMany({
        data: [
          ...users.map((userId) => ({
            organizationId: org,
            userId,
            role:
              userId === owner
                ? ("OWNER" as const)
                : userId === admin
                  ? ("ADMIN" as const)
                  : ("STAFF" as const),
          })),
          { organizationId: other, userId: owner, role: "OWNER" },
        ],
      });
      const payload = {
        organizationId: org,
        title: "Lifecycle regression",
        assigneeIds: [staff],
        subTasks: ["Verify proof"],
        dueAt: "2026-12-31T12:00:00Z",
      };
      assert.equal(
        (await request("/org/tasks", peer, "POST", payload)).status,
        403,
      );
      const created = await request("/org/tasks", owner, "POST", payload);
      assert.equal(created.status, 201, await created.clone().text());
      const task = (await created.json()) as OfficeTask;
      assert.equal((await read(task.id)).id, task.id);
      assert.equal((await read(task.id)).assignees[0].status, "PENDING");
      assert.equal(
        (
          await request(
            `/office/tasks/${task.id}?organizationId=${other}`,
            owner,
          )
        ).status,
        404,
      );
      assert.equal(
        (
          await request(`/org/tasks/${task.id}/status`, owner, "PATCH", {
            status: "IN_PROGRESS",
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await request(`/org/tasks/${task.id}/status`, staff, "PATCH", {
            status: "IN_PROGRESS",
          })
        ).status,
        200,
      );
      assert.equal((await read(task.id)).assignees[0].status, "IN_PROGRESS");
      assert.equal(
        (
          await request(
            `/org/tasks/${task.id}/subtasks/${task.subTasks[0].id}`,
            staff,
            "PATCH",
            { isCompleted: true },
          )
        ).status,
        200,
      );
      assert.equal((await read(task.id)).subTasks[0].isCompleted, true);
      assert.equal(
        (
          await request(
            `/org/tasks/${task.id}/submit-completion`,
            peer,
            "POST",
            images(),
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await request(
            `/org/tasks/${task.id}/submit-completion`,
            staff,
            "POST",
            images(),
          )
        ).status,
        200,
      );
      const submitted = (await read(task.id)).assignees[0];
      assert.equal(submitted.status, "PENDING_REVIEW");
      assert.equal(submitted.evidenceImages.length, 1);
      const evidence = submitted.evidenceImages[0].url;
      const filename = path.basename(evidence);
      assert.equal(
        (
          await request(
            `/office/evidence/${filename}?organizationId=${org}`,
            staff,
          )
        ).status,
        200,
      );
      assert.equal(
        (
          await request(
            `/office/evidence/${filename}?organizationId=${org}`,
            peer,
          )
        ).status,
        404,
      );
      // Assert actual upload persistence. Express sendFile's default hidden-path
      // policy blocks binary reads when this checkout lives under .codex.
      const stored = await readFile(
        path.resolve(__dirname, "../../../uploads/task-evidence", filename),
      );
      assert.equal(stored.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      const review = {
        assigneeId: submitted.id,
        performanceStars: 9,
        productivityPercent: 95,
        note: "Checked locally",
      };
      assert.equal(
        (await request(`/org/tasks/${task.id}/approve`, staff, "PATCH", review))
          .status,
        403,
      );
      assert.equal(
        (await request(`/org/tasks/${task.id}/approve`, admin, "PATCH", review))
          .status,
        200,
      );
      const completed = (await read(task.id)).assignees[0];
      assert.equal(completed.id, submitted.id);
      assert.equal(completed.status, "DONE");
      assert.equal(completed.performanceStars, 9);
      assert.ok(completed.approvedAt);
      assert.equal(
        (await request(`/org/tasks/${task.id}/approve`, admin, "PATCH", review))
          .status,
        400,
      );
      assert.equal(
        await prisma.organizationTaskApprovalLog.count({
          where: { assigneeId: submitted.id, action: "APPROVED" },
        }),
        1,
      );
      await prisma.organization.update({
        where: { id: org },
        data: { businessTasksEnabled: false },
      });
      assert.equal(
        (await request(`/office/tasks?organizationId=${org}`, owner)).status,
        403,
      );
      assert.equal(
        (
          await request(
            `/business/organizations/${org}/owner-finance/2026?date=2026-12-23`,
            owner,
          )
        ).status,
        200,
      );
      await prisma.organization.update({
        where: { id: org },
        data: { businessTasksEnabled: true },
      });
      await prisma.organizationMember.updateMany({
        where: { organizationId: org, userId: staff },
        data: { isActive: false },
      });
      assert.equal(
        (await request(`/office/tasks?organizationId=${org}`)).status,
        403,
      );
      assert.equal(
        (
          await request(`/org/tasks/${task.id}/status`, staff, "PATCH", {
            status: "IN_PROGRESS",
          })
        ).status,
        403,
      );
    } finally {
      const uploads = await prisma.organizationTaskEvidenceImage.findMany({
        where: { assignee: { task: { organizationId: { in: [org, other] } } } },
        select: { url: true },
      });
      for (const upload of uploads)
        await unlink(
          path.resolve(
            __dirname,
            "../../../uploads/task-evidence",
            path.basename(upload.url),
          ),
        ).catch(() => undefined);
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await prisma.organizationTask.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.organizationMember.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await prisma.organization.deleteMany({
        where: { id: { in: [org, other] } },
      });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      await prisma.$disconnect();
    }
  },
);
