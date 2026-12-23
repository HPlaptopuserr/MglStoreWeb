import { Router, type Request, type Router as ExpressRouter } from "express";
import { prisma } from "@mgl/database";
import { requireAuth, type AuthPayload } from "../../middleware/auth";
import {
  canManageOrganizationTasks,
  canAssignTaskToRole,
} from "../../services/task-assignment-policy";
import { findOrganizationTasks } from "../business/org-tasks.routes";
import { type TaskWithRelations } from "../../services/tasks/payload";

const actor = (req: Request) => (req as Request & { user: AuthPayload }).user;
export async function officeMemberships(userId: string) {
  return prisma.organizationMember.findMany({
    where: {
      userId,
      isActive: true,
      deletedAt: null,
      user: { isActive: true, deletedAt: null },
      OR: [{ role: "OWNER" }, { organization: { businessTasksEnabled: true } }],
      organization: {
        status: "ACTIVE",
        deletedAt: null,
      },
    },
    select: {
      organizationId: true,
      role: true,
      capabilities: true,
      organization: {
        select: {
          id: true,
          name: true,
          businessAttendanceEnabled: true,
          businessTasksEnabled: true,
        },
      },
      user: {
        select: {
          id: true,
          email: true,
          profile: { select: { fullName: true } },
        },
      },
    },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
  });
}
export function officeTaskPayload(
  task: TaskWithRelations,
  userId: string,
  manage: boolean,
) {
  return {
    id: task.id,
    organizationId: task.organizationId,
    title: task.title,
    description: task.description,
    priority: task.priority,
    dueAt: task.dueAt,
    createdAt: task.createdAt,
    createdBy: {
      id: task.createdBy.id,
      fullName: task.createdBy.profile?.fullName || "Ажилтан",
    },
    assignees: task.assignees
      .filter((a) => manage || a.userId === userId)
      .map((a) => ({
        id: a.id,
        userId: a.userId,
        fullName: a.user.profile?.fullName || "Ажилтан",
        status: a.status,
        submittedAt: a.submittedAt,
        approvedAt: a.approvedAt,
        performanceStars: a.performanceStars,
        productivityPercent: a.productivityPercent,
        evaluationNote: a.evaluationNote,
        evidenceImages: a.evidenceImages.map((i) => ({
          id: i.id,
          url: i.url,
          originalName: i.originalName,
        })),
      })),
    subTasks: task.subTasks.map((s) => ({
      id: s.id,
      title: s.title,
      isCompleted: s.isCompleted,
    })),
    comments: task.comments.map((c) => ({
      id: c.id,
      body: c.body,
      createdAt: c.createdAt,
      author: {
        id: c.author.id,
        fullName: c.author.profile?.fullName || "Ажилтан",
      },
    })),
  };
}
export const officeRoutes: ExpressRouter = Router();
officeRoutes.use("/office", requireAuth, (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
officeRoutes.get("/office/session", async (req, res) => {
  const user = actor(req);
  const memberships = await officeMemberships(user.userId);
  if (!memberships.length)
    return res.status(403).json({
      message: "Ажлын хэсэгт хандах эрхтэй байгууллага байхгүй байна.",
    });
  const departments = await prisma.workforceDepartment.findMany({
    where: {
      managerId: user.userId,
      organizationId: { in: memberships.map((m) => m.organizationId) },
    },
    select: { organizationId: true },
  });
  const organizations = memberships.map((m) => ({
    id: m.organizationId,
    name: m.organization.name,
    role: m.role,
    canUseTasks: m.organization.businessTasksEnabled,
    canManageTasks:
      m.organization.businessTasksEnabled && canManageOrganizationTasks(m.role),
    canViewFinance: m.role === "OWNER",
    canOpenAttendance:
      m.organization.businessAttendanceEnabled &&
      (canManageOrganizationTasks(m.role) ||
        m.capabilities.includes("WORKFORCE_ATTENDANCE_VIEW") ||
        departments.some((d) => d.organizationId === m.organizationId)),
  }));
  const profile = memberships[0].user;
  return res.json({
    user: { id: profile.id, name: profile.profile?.fullName || profile.email },
    organizations,
    organizationId: organizations.some((o) => o.id === user.organizationId)
      ? user.organizationId
      : null,
  });
});
officeRoutes.get("/office/members", async (req, res) => {
  const member = (await officeMemberships(actor(req).userId)).find(
    (m) => m.organizationId === req.query.organizationId,
  );
  if (
    !member ||
    !member.organization.businessTasksEnabled ||
    !canManageOrganizationTasks(member.role)
  )
    return res.status(403).json({ message: "Ажилтан сонгох эрхгүй байна." });
  const members = await prisma.organizationMember.findMany({
    where: {
      organizationId: member.organizationId,
      isActive: true,
      deletedAt: null,
      user: { isActive: true, deletedAt: null },
    },
    select: {
      userId: true,
      role: true,
      workforceDisplayName: true,
      user: {
        select: { email: true, profile: { select: { fullName: true } } },
      },
    },
  });
  return res.json(
    members
      .filter((m) => canAssignTaskToRole(member.role, m.role))
      .map((m) => ({
        id: m.userId,
        role: m.role,
        name:
          m.workforceDisplayName ||
          m.user.profile?.fullName ||
          "Нэргүй ажилтан",
      })),
  );
});
async function tasks(req: Request, res: import("express").Response) {
  const userId = actor(req).userId;
  const member = (await officeMemberships(userId)).find(
    (m) => m.organizationId === req.query.organizationId,
  );
  if (!member || !member.organization.businessTasksEnabled)
    return res
      .status(403)
      .json({ message: "Энэ байгууллагад хандах эрхгүй байна." });
  const manage = canManageOrganizationTasks(member.role);
  const scope =
    manage && ["all", "created"].includes(String(req.query.scope))
      ? (req.query.scope as "all" | "created")
      : "assigned";
  const items = await findOrganizationTasks({
    organizationId: member.organizationId,
    userId,
    scope,
    taskId: req.params.taskId,
  });
  if (req.params.taskId && !items.length)
    return res.status(404).json({ message: "Даалгавар олдсонгүй." });
  const data = items.map((t) => officeTaskPayload(t, userId, manage));
  return res.json(req.params.taskId ? data[0] : data);
}
officeRoutes.get("/office/tasks", tasks);
officeRoutes.get("/office/tasks/:taskId", tasks);

officeRoutes.get("/office/evidence/:filename", async (req, res) => {
  const userId = actor(req).userId;
  const member = (await officeMemberships(userId)).find(
    (m) => m.organizationId === req.query.organizationId,
  );
  if (
    !member ||
    !member.organization.businessTasksEnabled ||
    !/^[a-zA-Z0-9-]+\.(jpg|jpeg|png|webp)$/i.test(req.params.filename)
  )
    return res.status(403).json({ message: "Зураг харах эрхгүй байна." });
  const manage = canManageOrganizationTasks(member.role);
  const image = await prisma.organizationTaskEvidenceImage.findFirst({
    where: {
      url: `/api/org/tasks/evidence/uploads/${req.params.filename}`,
      assignee: {
        ...(manage ? {} : { userId }),
        task: { organizationId: member.organizationId },
      },
    },
    select: { assignee: { select: { taskId: true } } },
  });
  if (!image) return res.status(404).json({ message: "Зураг олдсонгүй." });
  const visible = await findOrganizationTasks({
    organizationId: member.organizationId,
    userId,
    taskId: image.assignee.taskId,
    scope: manage ? "all" : "assigned",
  });
  return visible.length
    ? res.json({ ok: true })
    : res.status(404).json({ message: "Зураг олдсонгүй." });
});
