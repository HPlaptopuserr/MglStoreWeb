import { createHash } from "node:crypto";
import { prisma } from "@mgl/database";
import { object, text, GroupError } from "../organization-groups/policy";
import { createTask, type CreateTaskInput } from "../tasks/commands";
import { createDailyPlan, TaskPlanError } from "../tasks/daily-plan";
import { taskPayloadInclude } from "../tasks/payload";
import { membership } from "./access";
import { instant, slots, slotJson } from "./policy";
import { assertNoConflict, lockPerson } from "./conflicts";
export async function createSelfPlan(actorId: string, value: unknown) {
  const b = object(value),
    organizationId = text(b.organizationId),
    title = text(b.title, 200),
    description = text(b.description, 4000, true);
  if (!["ORGANIZATION", "PRIVATE"].includes(String(b.visibility)))
    throw new GroupError(400, "Хэнд харагдахыг сонгоно уу.");
  const visibility = String(b.visibility),
    dueAt = instant(b.dueAt),
    plannedStartAt = instant(b.plannedStartAt);
  if (plannedStartAt > dueAt)
    throw new GroupError(400, "Эхлэх хугацаа дуусахаас өмнө байна.");
  const working = slots(b.slots ?? [], false);
  if (working.some((s) => s.endAt > dueAt))
    throw new GroupError(400, "Ажиллах цаг эцсийн хугацаанаас хэтэрч байна.");
  const priority = b.priority;
  if (
    priority !== "LOW" &&
    priority !== "NORMAL" &&
    priority !== "HIGH" &&
    priority !== "URGENT"
  )
    throw new GroupError(400, "Ажлын зэрэг буруу байна.");
  const subTasks = b.subTasks ?? [];
  if (!Array.isArray(subTasks) || subTasks.length > 20)
    throw new GroupError(400, "20 хүртэл дэд ажил оруулна уу.");
  const planPeriod = b.planPeriod == null ? null : text(b.planPeriod);
  if (planPeriod && !["WEEK", "MONTH", "QUARTER", "YEAR"].includes(planPeriod))
    throw new GroupError(400, "Хугацааны загвар буруу байна.");
  if (b.blocksTime === true && !working.length)
    throw new GroupError(400, "Цаг хаах бол ажиллах цагийн хэсэг сонгоно уу.");
  const input: CreateTaskInput = {
    title,
    description,
    priority,
    dueAt,
    plannedStartAt,
    planPeriod,
    assigneeIds: [actorId],
    subTasks: subTasks.map((v: unknown) => text(v, 200)),
    calendarVisibility: visibility,
    blocksTime: b.blocksTime === true,
  };
  if (b.recurrence !== undefined && b.recurrence !== null) {
    if (working.length || input.blocksTime)
      throw new GroupError(
        400,
        "Давтагдах ажлын өдөр бүрийн ажиллах цагийг тусад нь товлоно уу.",
      );
    await membership(prisma, actorId, organizationId);
    try {
      return (
        await createDailyPlan(organizationId, actorId, input, b.recurrence)
      ).tasks;
    } catch (error: unknown) {
      if (error instanceof TaskPlanError)
        throw new GroupError(error.status, error.message);
      throw error;
    }
  }
  const key = text(b.clientRequestId, 100);
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(key))
    throw new GroupError(400, "Давтагдашгүй дугаар буруу байна.");
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ ...input, working: slotJson(working) }))
    .digest("hex");
  return prisma.$transaction(async (db) => {
    await membership(db, actorId, organizationId);
    await lockPerson(db, actorId);
    const previous = await db.organizationTask.findUnique({
      where: {
        organizationId_createdById_selfPlanKey: {
          organizationId,
          createdById: actorId,
          selfPlanKey: key,
        },
      },
      include: taskPayloadInclude,
    });
    if (previous) {
      if (previous.selfPlanFingerprint !== fingerprint || previous.deletedAt)
        throw new GroupError(
          409,
          "Төлөвлөгөөний хүсэлт өмнө ашиглагдсан байна.",
        );
      return [previous];
    }
    if (input.blocksTime) await assertNoConflict(db, actorId, working);
    const task = await createTask(db, organizationId, actorId, input);
    await db.organizationTask.update({
      where: { id: task.id },
      data: { selfPlanKey: key, selfPlanFingerprint: fingerprint },
    });
    if (working.length)
      await db.taskWorkingSlot.createMany({
        data: working.map((s) => ({ ...s, taskId: task.id, userId: actorId })),
      });
    return [task];
  });
}
