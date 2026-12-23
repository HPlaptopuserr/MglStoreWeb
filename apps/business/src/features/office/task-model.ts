import { officeDay } from "./api";
import type {
  OfficeAssignment,
  OfficeOrganization,
  OfficeTask,
  OfficeTaskStatus,
} from "./contracts";
export const taskStatuses: Record<OfficeTaskStatus, string> = {
  PENDING: "Төлөвлөсөн",
  IN_PROGRESS: "Хийгдэж буй",
  PENDING_REVIEW: "Хянаж батлах",
  DONE: "Батлагдсан",
  CANCELLED: "Цуцалсан",
};
export function taskAssignments(
  tasks: OfficeTask[],
  userId: string,
  scope: "assigned" | "all",
) {
  return tasks.flatMap((task) =>
    task.assignees
      .filter((assignment) => scope === "all" || assignment.userId === userId)
      .map((assignment) => ({ task, assignment })),
  );
}
export function taskProgress(assignments: OfficeAssignment[]) {
  const active = assignments.filter((item) => item.status !== "CANCELLED");
  const approved = active.filter(
    (item) => item.status === "DONE" && item.approvedAt !== null,
  ).length;
  return {
    total: active.length,
    approved,
    submitted: active.filter((item) => item.status === "PENDING_REVIEW").length,
    percent: active.length
      ? Math.round((approved / active.length) * 100)
      : null,
  };
}
export function officeTabs(
  organization: OfficeOrganization,
): ("tasks" | "finance")[] {
  const tabs: ("tasks" | "finance")[] = [];
  if (organization.role === "OWNER" && organization.canViewFinance)
    tabs.push("finance");
  if (organization.canUseTasks) tabs.push("tasks");
  return tabs;
}
export function ownActionAllowed(
  assignment: OfficeAssignment | undefined,
  userId: string,
): boolean {
  return Boolean(
    assignment &&
    assignment.userId === userId &&
    ["PENDING", "IN_PROGRESS"].includes(assignment.status),
  );
}

export function taskDueYear(task: Pick<OfficeTask, "dueAt">): string | null {
  return task.dueAt ? officeDay(new Date(task.dueAt)).slice(0, 4) : null;
}
