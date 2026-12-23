import { strict as assert } from "node:assert";
import { test } from "node:test";
import type {
  OfficeAssignment,
  OfficeOrganization,
  OfficeTask,
} from "./contracts";
import {
  money,
  officeDay,
  officeStamp,
  officePath,
  officeRequest,
  OfficeError,
} from "./api";
import { expenseGroups, sumAmounts, validMoney } from "./finance-model";
import {
  officeTabs,
  ownActionAllowed,
  taskAssignments,
  taskDueYear,
  taskProgress,
} from "./task-model";
const assignment = (
  id: string,
  userId: string,
  status: OfficeAssignment["status"],
  approvedAt: string | null = null,
): OfficeAssignment => ({
  id,
  userId,
  fullName: userId,
  status,
  submittedAt: null,
  approvedAt,
  performanceStars: null,
  productivityPercent: null,
  evaluationNote: null,
  evidenceImages: [],
});
const organization = (
  role: OfficeOrganization["role"],
  canViewFinance: boolean,
): OfficeOrganization => ({
  id: "org",
  name: "Байгууллага",
  role,
  canManageTasks: role !== "STAFF",
  canUseTasks: true,
  canViewFinance,
  canOpenAttendance: role !== "STAFF",
});
const task: OfficeTask = {
  id: "task",
  organizationId: "org",
  title: "Жилийн ажил",
  description: null,
  priority: "NORMAL",
  dueAt: "2026-12-31T16:00:00.000Z",
  createdAt: "2026-12-23T00:00:00.000Z",
  createdBy: { id: "owner", fullName: "Эзэмшигч" },
  assignees: [
    assignment("a", "staff", "IN_PROGRESS"),
    assignment("b", "other", "PENDING_REVIEW"),
  ],
  subTasks: [],
  comments: [],
};
test("finance requires both actual OWNER role and owner capability; staff and admin only receive tasks", () => {
  assert.deepEqual(officeTabs(organization("STAFF", true)), ["tasks"]);
  assert.deepEqual(officeTabs(organization("ADMIN", true)), ["tasks"]);
  assert.deepEqual(officeTabs(organization("OWNER", false)), ["tasks"]);
  assert.deepEqual(officeTabs(organization("OWNER", true)), [
    "finance",
    "tasks",
  ]);
  assert.deepEqual(
    officeTabs({
      ...organization("OWNER", true),
      canUseTasks: false,
      canManageTasks: false,
    }),
    ["finance"],
  );
});
test("assigned view contains only own assignments; locked submissions cannot be edited", () => {
  assert.deepEqual(
    taskAssignments([task], "staff", "assigned").map(
      (row) => row.assignment.id,
    ),
    ["a"],
  );
  assert.equal(taskAssignments([task], "owner", "all").length, 2);
  assert.equal(ownActionAllowed(task.assignees[0], "staff"), true);
  assert.equal(ownActionAllowed(task.assignees[0], "other"), false);
  assert.equal(ownActionAllowed(task.assignees[1], "other"), false);
});
test("completion counts approved assignments only and excludes cancellation from denominator", () => {
  const values = [
    assignment("done", "a", "DONE", "2026-12-23"),
    assignment("legacy", "b", "DONE"),
    assignment("review", "c", "PENDING_REVIEW"),
    assignment("cancel", "d", "CANCELLED"),
  ];
  assert.deepEqual(taskProgress(values), {
    total: 3,
    approved: 1,
    submitted: 1,
    percent: 33,
  });
  assert.deepEqual(taskProgress([]), {
    total: 0,
    approved: 0,
    submitted: 0,
    percent: null,
  });
});
test("yearly task filter uses Ulaanbaatar deadline, independently of attendance limits", () => {
  assert.equal(taskDueYear(task), "2027");
  assert.equal(officeStamp("2026-12-31T16:00:00Z", true), "2027.01.01 00:00");
  assert.equal(taskDueYear({ dueAt: null }), null);
  assert.equal(officeDay(new Date("2026-12-31T16:00:00Z")), "2027-01-01");
});
test("financial groups are explicit and money never loses cents in large totals", () => {
  assert.deepEqual(
    expenseGroups.map((group) => group.title),
    ["Цалин, НДШ", "Түрээс, ашиглалт", "Хоол, хангамж", "Бусад зардал"],
  );
  assert.equal(
    sumAmounts(["999999999999999.99", "0.01"]),
    "1000000000000000.00",
  );
  assert.equal(sumAmounts(["0.10", "0.20", "-0.01"]), "0.29");
  assert.match(money("999999999999999.99"), /999.*999.*999.*999.*999\.99/);
  assert.equal(money(null), "—");
  assert.equal(money("invalid"), "—");
  assert.equal(money("-0.50"), "-0.5 ₮");
  for (const value of ["-1", "1.001", "Infinity", "NaN", "1e9"])
    assert.equal(validMoney(value), false);
  assert.equal(validMoney("", true), true);
  assert.equal(validMoney("0"), true);
});
test("office request preserves abort scope and conflict status for explicit reload handling", async () => {
  const original = globalThis.fetch;
  const controller = new AbortController();
  let received: RequestInit | undefined;
  globalThis.fetch = async (_input, options) => {
    received = options;
    return new Response(JSON.stringify({ message: "Өөрчлөгдсөн" }), {
      status: 409,
    });
  };
  try {
    await assert.rejects(
      officeRequest(
        officePath("finance/2026", "other org", { date: "2026-12-23" }),
        { signal: controller.signal },
      ),
      (error) =>
        error instanceof OfficeError &&
        error.status === 409 &&
        error.message === "Өөрчлөгдсөн",
    );
    assert.equal(received?.signal, controller.signal);
    assert.equal(received?.cache, "no-store");
    assert.match(officePath("tasks", "other org"), /organizationId=other\+org/);
  } finally {
    globalThis.fetch = original;
  }
});
