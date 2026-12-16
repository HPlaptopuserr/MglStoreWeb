import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { prisma, type Prisma } from "@mgl/database";
import { editTaskPlan } from "./edit-plan";
import { TaskPlanError } from "./daily-plan";

function fixture(
  t: TestContext,
  overrides: {
    plannedStartAt?: Date | null;
    recurrenceKey?: string | null;
    recurrenceDate?: string | null;
  } = {},
) {
  const task = {
    id: "plan",
    organizationId: "org",
    createdById: "actor",
    title: "Plan",
    description: null,
    priority: "NORMAL",
    planPeriod: "WEEK",
    plannedStartAt: new Date("2030-01-07T01:00:00Z") as Date | null,
    dueAt: new Date("2030-01-11T10:00:00Z"),
    updatedAt: new Date("2030-01-01T00:00:00Z"),
    recurrenceKey: null as string | null,
    recurrenceDate: null as string | null,
    recurrenceTimeZone: "Asia/Ulaanbaatar",
    assignees: [{ id: "assignment", userId: "actor", status: "PENDING" }],
    ...overrides,
  };
  const restore: (() => void)[] = [];
  const replace = (target: object, method: string, replacement: unknown) => {
    const original: unknown = Reflect.get(target, method);
    Reflect.set(target, method, replacement);
    restore.push(() => {
      Reflect.set(target, method, original);
    });
  };
  t.after(() => {
    restore.reverse().forEach((undo) => undo());
  });
  const writes: Prisma.OrganizationTaskUpdateInput[] = [];
  replace(
    prisma,
    "$transaction",
    async (run: (db: Prisma.TransactionClient) => Promise<unknown>) =>
      run(prisma),
  );
  replace(prisma, "$queryRaw", async () => []);
  replace(prisma.organizationTask, "findFirst", async () => task);
  replace(prisma.organizationMember, "findFirst", async () => ({
    role: "OWNER",
  }));
  replace(
    prisma.organizationTask,
    "update",
    async (args: Prisma.OrganizationTaskUpdateArgs) => {
      writes.push(args.data);
      return { ...task, ...args.data };
    },
  );
  return {
    task,
    writes,
    body: {
      title: "Updated plan",
      description: "Notes",
      priority: "HIGH",
      dueAt: "2030-01-14T10:00:00Z",
      updatedAt: task.updatedAt.toISOString(),
    },
  };
}

test("legacy deadline edits retain the existing start and period", async (t) => {
  const { task, writes, body } = fixture(t);
  await editTaskPlan(task.id, "actor", body);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0]?.plannedStartAt, task.plannedStartAt);
  assert.equal(writes[0]?.planPeriod, "WEEK");
  assert.deepEqual(writes[0]?.dueAt, new Date(body.dueAt));
});

test("new clients can edit both endpoints without losing the period", async (t) => {
  const { task, writes, body } = fixture(t);
  const plannedStartAt = "2030-01-09T01:00:00Z";
  await editTaskPlan(task.id, "actor", { ...body, plannedStartAt });
  assert.deepEqual(writes[0]?.plannedStartAt, new Date(plannedStartAt));
  assert.equal(writes[0]?.planPeriod, "WEEK");
});

test("legacy deadline before the existing start is rejected without erasing it", async (t) => {
  const { task, writes, body } = fixture(t);
  await assert.rejects(
    () =>
      editTaskPlan(task.id, "actor", {
        ...body,
        dueAt: "2030-01-01T10:00:00Z",
      }),
    (error: unknown) => error instanceof TaskPlanError && error.status === 400,
  );
  assert.equal(writes.length, 0);
});

test("invalid or reversed new ranges never reach an update", async (t) => {
  const { task, writes, body } = fixture(t);
  for (const plannedStartAt of [null, "invalid", "2030-02-01T00:00:00Z"]) {
    await assert.rejects(
      () => editTaskPlan(task.id, "actor", { ...body, plannedStartAt }),
      (error: unknown) =>
        error instanceof TaskPlanError && error.status === 400,
    );
  }
  assert.equal(writes.length, 0);
});

test("same-day plans remain valid", async (t) => {
  const { task, writes, body } = fixture(t);
  await editTaskPlan(task.id, "actor", { ...body, plannedStartAt: body.dueAt });
  assert.deepEqual(writes[0]?.plannedStartAt, writes[0]?.dueAt);
});

test("recurring occurrence can move earlier in the same day", async (t) => {
  const { task, writes, body } = fixture(t, {
    recurrenceKey: "daily",
    recurrenceDate: "2030-01-11",
    plannedStartAt: new Date("2030-01-11T10:00:00Z"),
  });
  await editTaskPlan(task.id, "actor", {
    ...body,
    dueAt: "2030-01-11T09:00:00Z",
  });
  assert.deepEqual(writes[0]?.plannedStartAt, writes[0]?.dueAt);
  assert.equal(writes[0]?.planPeriod, "WEEK");
});

test("recurring occurrence cannot move to a different date", async (t) => {
  const { task, writes, body } = fixture(t, {
    recurrenceKey: "daily",
    recurrenceDate: "2030-01-11",
  });
  await assert.rejects(
    () => editTaskPlan(task.id, "actor", body),
    (error: unknown) => error instanceof TaskPlanError && error.status === 400,
  );
  assert.equal(writes.length, 0);
});

test("concurrent edits remain protected by updatedAt", async (t) => {
  const { task, writes, body } = fixture(t);
  await assert.rejects(
    () =>
      editTaskPlan(task.id, "actor", {
        ...body,
        updatedAt: "2029-01-01T00:00:00Z",
      }),
    (error: unknown) => error instanceof TaskPlanError && error.status === 409,
  );
  assert.equal(writes.length, 0);
});
