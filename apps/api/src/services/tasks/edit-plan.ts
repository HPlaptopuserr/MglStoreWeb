import { slots } from "../scheduling/policy";
import { assertNoConflict, lockPerson } from "../scheduling/conflicts";
import { OrganizationTaskPriority, prisma } from "@mgl/database";
import { canManageOrganizationTasks } from "../task-assignment-policy";
import { wallNow } from "../workforce/calculation";
import { TaskPlanError } from "./daily-plan";
import { taskPayloadInclude } from "./payload";

interface EditableSubTask {
  id?: string;
  title: string;
}

function subTaskEdits(value: unknown): EditableSubTask[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 20)
    throw new TaskPlanError(400, "20 хүртэл дэд ажил оруулна уу.");
  const ids = new Set<string>();
  return value.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new TaskPlanError(400, "Дэд ажлын мэдээлэл буруу байна.");
    const input = item as Record<string, unknown>;
    if (
      typeof input.title !== "string" ||
      !input.title.trim() ||
      input.title.trim().length > 200
    )
      throw new TaskPlanError(400, "Дэд ажлын нэр 1–200 тэмдэгт байна.");
    if (
      input.id !== undefined &&
      (typeof input.id !== "string" || !input.id.trim())
    )
      throw new TaskPlanError(400, "Дэд ажлын ID буруу байна.");
    const id = typeof input.id === "string" ? input.id : undefined;
    if (id && ids.has(id))
      throw new TaskPlanError(400, "Нэг дэд ажлыг давхар оруулж болохгүй.");
    if (id) ids.add(id);
    return { ...(id ? { id } : {}), title: input.title.trim() };
  });
}

export async function editTaskPlan(
  taskId: string,
  actorId: string,
  value: unknown,
) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new TaskPlanError(400, "Засварын мэдээлэл буруу байна.");
  const body = value as Record<string, unknown>;
  if (
    typeof body.title !== "string" ||
    !body.title.trim() ||
    body.title.trim().length > 200 ||
    typeof body.description !== "string" ||
    body.description.length > 4000 ||
    typeof body.priority !== "string" ||
    !Object.values<string>(OrganizationTaskPriority).includes(body.priority) ||
    typeof body.dueAt !== "string"
  )
    throw new TaskPlanError(
      400,
      "Гарчиг, тайлбар, зэрэг, хугацаагаа шалгана уу.",
    );
  const title = body.title.trim(),
    description = body.description.trim(),
    priority = body.priority as OrganizationTaskPriority,
    dueAt = new Date(body.dueAt);
  if (!Number.isFinite(+dueAt))
    throw new TaskPlanError(400, "Дуусах огноо буруу байна.");
  const subTasks = subTaskEdits(body.subTasks);
  const working =
    body.workingSlots === undefined
      ? undefined
      : slots(body.workingSlots, false);
  if (
    body.calendarVisibility !== undefined &&
    !["LEGACY", "PRIVATE", "ORGANIZATION"].includes(
      String(body.calendarVisibility),
    )
  )
    throw new TaskPlanError(400, "Харагдах хүрээ буруу байна.");
  if (body.blocksTime !== undefined && typeof body.blocksTime !== "boolean")
    throw new TaskPlanError(400, "Цаг хаах тохиргоо буруу байна.");
  return prisma.$transaction(async (db) => {
    if (working !== undefined || body.blocksTime !== undefined)
      await lockPerson(db, actorId);
    // Evidence submission and approval update these same assignment rows.
    await db.$queryRaw`SELECT id FROM "OrganizationTaskAssignee" WHERE "taskId" = ${taskId} ORDER BY id FOR UPDATE`;
    const task = await db.organizationTask.findFirst({
      where: { id: taskId, deletedAt: null },
      include: {
        assignees: true,
        subTasks: true,
        scheduleRequest: true,
        workingSlots: true,
      },
    });
    if (!task) throw new TaskPlanError(404, "Ажил олдсонгүй.");
    if (
      task.scheduleRequest ||
      (task.calendarVisibility === "PRIVATE" && task.createdById !== actorId)
    )
      throw new TaskPlanError(403, "Энэ төлөвлөгөөг өөрчлөх эрхгүй байна.");
    if (
      typeof body.updatedAt !== "string" ||
      +new Date(body.updatedAt) !== +task.updatedAt
    )
      throw new TaskPlanError(
        409,
        "Ажил өөрчлөгдсөн байна. Шинэчилж дахин засна уу.",
      );
    const member = await db.organizationMember.findFirst({
      where: {
        organizationId: task.organizationId,
        userId: actorId,
        isActive: true,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
        organization: { status: "ACTIVE", deletedAt: null },
      },
    });
    const ownPlan =
      task.createdById === actorId &&
      task.assignees.length === 1 &&
      task.assignees[0]?.userId === actorId;
    if (
      (working !== undefined ||
        body.calendarVisibility !== undefined ||
        body.blocksTime !== undefined) &&
      !ownPlan
    )
      throw new TaskPlanError(
        403,
        "Зөвхөн өөрийн төлөвлөгөөний ажиллах цаг, нууцлалыг өөрчилнө.",
      );
    if (
      working !== undefined &&
      (task.recurrenceKey || task.recurrenceDate) &&
      working.length
    )
      throw new TaskPlanError(
        400,
        "Давтагдах ажлын цагийг тусад нь товлоно уу.",
      );
    if ((working ?? task.workingSlots ?? []).some((s) => s.endAt > dueAt))
      throw new TaskPlanError(
        400,
        "Ажиллах цаг эцсийн хугацаанаас хэтэрч байна.",
      );
    const blocksTime =
      typeof body.blocksTime === "boolean" ? body.blocksTime : task.blocksTime;
    if (blocksTime && !(working ?? task.workingSlots ?? []).length)
      throw new TaskPlanError(
        400,
        "Цаг хаах бол ажиллах цагийн хэсэг сонгоно уу.",
      );
    if ((working !== undefined || body.blocksTime !== undefined) && blocksTime)
      await assertNoConflict(
        db,
        actorId,
        working ?? task.workingSlots ?? [],
        task.id,
      );
    if (!member || (!canManageOrganizationTasks(member.role) && !ownPlan))
      throw new TaskPlanError(403, "Энэ ажлыг засах эрхгүй байна.");
    if (
      !task.assignees.length ||
      task.assignees.some((a) => !["PENDING", "IN_PROGRESS"].includes(a.status))
    )
      throw new TaskPlanError(
        409,
        "Шалгуулсан, батлагдсан эсвэл цуцлагдсан ажлыг засахгүй.",
      );
    if (
      task.recurrenceDate &&
      wallNow(task.recurrenceTimeZone ?? "Asia/Ulaanbaatar", dueAt)
        .toISOString()
        .slice(0, 10) !== task.recurrenceDate
    )
      throw new TaskPlanError(
        400,
        "Давтагдах ажлын өдрийг өөрчлөхгүй. Тухайн өдрийн цагийг засаж болно.",
      );
    // Older apps only send dueAt. Keep their existing range instead of
    // collapsing a multi-day plan when its deadline changes.
    let plannedStartAt = task.plannedStartAt;
    if (body.plannedStartAt !== undefined) {
      if (typeof body.plannedStartAt !== "string")
        throw new TaskPlanError(400, "Эхлэх огноо буруу байна.");
      plannedStartAt = new Date(body.plannedStartAt);
      if (!Number.isFinite(+plannedStartAt))
        throw new TaskPlanError(400, "Эхлэх огноо буруу байна.");
    }
    if (task.recurrenceDate || task.recurrenceKey) {
      if (
        body.plannedStartAt !== undefined &&
        plannedStartAt?.getTime() !== dueAt.getTime()
      )
        throw new TaskPlanError(
          400,
          "Давтагдах ажилд зөвхөн тухайн өдрийн цагийг засаж болно.",
        );
      // A recurring occurrence is one day, even when its time moves earlier.
      plannedStartAt = task.plannedStartAt ? dueAt : null;
    }
    if (plannedStartAt && plannedStartAt > dueAt)
      throw new TaskPlanError(
        400,
        "Дуусах хугацаа эхлэх хугацаанаас өмнө байж болохгүй.",
      );
    if (subTasks) {
      const currentIds = new Set(task.subTasks.map((item) => item.id));
      if (subTasks.some((item) => item.id && !currentIds.has(item.id)))
        throw new TaskPlanError(
          400,
          "Дэд ажил энэ төлөвлөгөөнд хамаарахгүй байна.",
        );
    }
    return db.organizationTask.update({
      where: { id: taskId },
      data: {
        ...(body.calendarVisibility !== undefined
          ? { calendarVisibility: String(body.calendarVisibility) }
          : {}),
        ...(body.blocksTime !== undefined ? { blocksTime } : {}),
        ...(working !== undefined
          ? {
              workingSlots: {
                deleteMany: {},
                create: working.map((s) => ({ ...s, userId: actorId })),
              },
            }
          : {}),
        title,
        description: description || null,
        priority,
        dueAt,
        plannedStartAt,
        planPeriod: task.planPeriod,
        ...(subTasks !== undefined && {
          subTasks: {
            deleteMany: {
              id: {
                in: task.subTasks
                  .filter(
                    (current) =>
                      !subTasks.some((item) => item.id === current.id),
                  )
                  .map((item) => item.id),
              },
            },
            update: subTasks.flatMap((item, sortOrder) =>
              item.id
                ? [
                    {
                      where: { id: item.id },
                      // Rename/reorder only: never reset saved completion state.
                      data: { title: item.title, sortOrder },
                    },
                  ]
                : [],
            ),
            create: subTasks.flatMap((item, sortOrder) =>
              item.id
                ? []
                : [
                    {
                      title: item.title,
                      sortOrder,
                    },
                  ],
            ),
          },
        }),
      },
      include: taskPayloadInclude,
    });
  });
}

export async function cancelTaskPlan(taskId: string, actorId: string) {
  return prisma.$transaction(async (db) => {
    await db.$queryRaw`SELECT id FROM "OrganizationTaskAssignee" WHERE "taskId" = ${taskId} ORDER BY id FOR UPDATE`;
    const task = await db.organizationTask.findFirst({
      where: { id: taskId, deletedAt: null },
      include: { assignees: true, scheduleRequest: true },
    });
    if (!task) throw new TaskPlanError(404, "Ажил олдсонгүй.");
    if (
      task.scheduleRequest ||
      (task.calendarVisibility === "PRIVATE" && task.createdById !== actorId)
    )
      throw new TaskPlanError(403, "Энэ төлөвлөгөөг өөрчлөх эрхгүй байна.");
    const member = await db.organizationMember.findFirst({
      where: {
        organizationId: task.organizationId,
        userId: actorId,
        isActive: true,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
        organization: { deletedAt: null, status: "ACTIVE" },
      },
    });
    if (
      !member ||
      (!canManageOrganizationTasks(member.role) && task.createdById !== actorId)
    )
      throw new TaskPlanError(403, "Ажил цуцлах эрхгүй байна.");
    const targets = task.assignees.filter(
      (a) => a.status !== "DONE" && a.status !== "CANCELLED",
    );
    if (!targets.length)
      throw new TaskPlanError(409, "Энэ ажил дууссан эсвэл цуцлагдсан байна.");
    await db.organizationTaskAssignee.updateMany({
      where: { id: { in: targets.map((a) => a.id) } },
      data: {
        status: "CANCELLED",
        completedAt: null,
        submittedAt: null,
        approvedAt: null,
        approvedById: null,
      },
    });
    await db.organizationTaskApprovalLog.createMany({
      data: targets.map((a) => ({
        assigneeId: a.id,
        approvedById: actorId,
        action: "CANCELLED",
        note: "Тухайн өдрийн ажлыг цуцалсан",
      })),
    });
    return db.organizationTask.findUniqueOrThrow({
      where: { id: taskId },
      include: taskPayloadInclude,
    });
  });
}
