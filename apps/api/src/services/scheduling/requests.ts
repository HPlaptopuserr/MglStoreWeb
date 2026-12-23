import { createHash } from "node:crypto";
import { prisma, type Prisma } from "@mgl/database";
import { object, text, GroupError } from "../organization-groups/policy";
import { createTask, approveTaskAssignment } from "../tasks/commands";
import { membership } from "./access";
import { requestAccess } from "./request-peers";
import { assertNoConflict, lockPerson } from "./conflicts";
import { schedule, slotJson, requestTransition, materialUrls } from "./policy";

type ScheduleRequest = Prisma.ScheduleRequestGetPayload<Record<string, never>>;

export async function requestParty(
  db: Prisma.TransactionClient,
  actorId: string,
  organizationId: string,
  r: ScheduleRequest,
) {
  await membership(db, actorId, organizationId);
  if (r.requesterId === actorId && r.requesterOrganizationId === organizationId)
    return "requester" as const;
  if (r.recipientId === actorId && r.recipientOrganizationId === organizationId)
    return "recipient" as const;
  throw new GroupError(403, "Зөвхөн хүсэлтийн хоёр талд харагдана.");
}
async function consent(db: Prisma.TransactionClient, r: ScheduleRequest) {
  await requestAccess(
    db,
    r.requesterId,
    r.requesterOrganizationId,
    r.recipientOrganizationId,
    r.groupId,
  );
  await membership(db, r.recipientId, r.recipientOrganizationId);
}
export async function createRequest(actorId: string, value: unknown) {
  const b = object(value),
    organizationId = text(b.organizationId),
    recipientOrganizationId = text(b.recipientOrganizationId),
    recipientId = text(b.recipientId);
  if (actorId === recipientId)
    throw new GroupError(
      400,
      "Өөртөө ажил хүсэхийн оронд төлөвлөгөө үүсгэнэ үү.",
    );
  const groupId = b.groupId ? text(b.groupId) : null;
  const title = text(b.title, 200),
    description = text(b.description, 4000, true),
    materials = materialUrls(b.materialUrls);
  const clientRequestId = text(b.clientRequestId, 100);
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(clientRequestId))
    throw new GroupError(400, "Хүсэлтийн давтагдашгүй дугаар буруу байна.");
  // New requests leave scheduling to the recipient. Retain validated timed
  // requests for compatibility with previously installed clients.
  const { dueAt, working } =
    b.requestedDueAt != null || b.slots != null
      ? schedule(b.slots, b.requestedDueAt)
      : { dueAt: null, working: [] };
  const input = {
    recipientOrganizationId,
    recipientId,
    groupId,
    title,
    description,
    materialUrls: materials,
    requestedDueAt: dueAt,
    proposedDueAt: dueAt,
    proposedSlots: slotJson(working),
  };
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");
  return prisma.$transaction(async (db) => {
    await requestAccess(
      db,
      actorId,
      organizationId,
      recipientOrganizationId,
      groupId,
    );
    await membership(db, recipientId, recipientOrganizationId);
    // Serialize retries without claiming any of the requested working time.
    await lockPerson(db, actorId);
    const previous = await db.scheduleRequest.findUnique({
      where: {
        requesterId_requesterOrganizationId_clientRequestId: {
          requesterId: actorId,
          requesterOrganizationId: organizationId,
          clientRequestId,
        },
      },
    });
    if (previous) {
      if (previous.fingerprint !== fingerprint)
        throw new GroupError(
          409,
          "Энэ хүсэлтийн дугаартай мэдээлэл өөр байна.",
        );
      return { request: previous, repeated: true };
    }
    const request = await db.scheduleRequest.create({
      data: {
        ...input,
        requesterId: actorId,
        requesterOrganizationId: organizationId,
        clientRequestId,
        fingerprint,
        proposedById: actorId,
      },
    });
    return { request, repeated: false };
  });
}
export async function changeRequest(
  actorId: string,
  requestId: string,
  value: unknown,
) {
  const b = object(value),
    organizationId = text(b.organizationId),
    action = text(b.action);
  if (!Number.isInteger(b.version) || Number(b.version) < 0)
    throw new GroupError(400, "Хүсэлтийн хувилбар дутуу байна.");
  return prisma.$transaction(async (db) => {
    await db.$queryRaw`SELECT id FROM "ScheduleRequest" WHERE id = ${requestId} FOR UPDATE`;
    const r = await db.scheduleRequest.findUnique({ where: { id: requestId } });
    if (!r) throw new GroupError(404, "Хүсэлт олдсонгүй.");
    const party = await requestParty(db, actorId, organizationId, r);
    if (r.version !== b.version)
      throw new GroupError(409, "Хүсэлт өөрчлөгдсөн байна. Шинэчилнэ үү.");
    const status = requestTransition(
      r.status,
      action,
      party,
      r.proposedById === actorId,
    );
    if (!["CANCEL", "REJECT"].includes(action)) await consent(db, r);
    await lockPerson(db, r.recipientId);
    if (r.taskId) {
      await db.$queryRaw`SELECT id FROM "OrganizationTaskAssignee" WHERE "taskId" = ${r.taskId} ORDER BY id FOR UPDATE`;
      const unfinished = await db.organizationTaskAssignee.count({
        where: {
          taskId: r.taskId,
          status: { notIn: ["PENDING", "IN_PROGRESS"] },
        },
      });
      if (unfinished)
        throw new GroupError(
          409,
          "Гүйцэтгэл илгээсэн эсвэл дууссан ажлын хугацаа, хүсэлтийг өөрчлөхгүй.",
        );
    }
    if (action === "PROPOSE") {
      const { dueAt, working } = schedule(b.slots, b.dueAt);
      return db.scheduleRequest.update({
        where: { id: r.id },
        data: {
          status,
          proposedSlots: slotJson(working),
          proposedDueAt: dueAt,
          proposedById: actorId,
          version: { increment: 1 },
        },
      });
    }
    let taskId = r.taskId;
    let confirmedSchedule: ReturnType<typeof schedule> | null = null;
    if (status === "CONFIRMED" && action !== "DECLINE_CHANGE") {
      const recipientSchedule =
        action === "ACCEPT" && (b.slots !== undefined || b.dueAt !== undefined);
      if (!recipientSchedule && !r.proposedDueAt)
        throw new GroupError(
          400,
          "Хүлээн авахдаа ажиллах цаг болон дуусах хугацааг сонгоно уу.",
        );
      confirmedSchedule = recipientSchedule
        ? schedule(b.slots, b.dueAt)
        : schedule(r.proposedSlots, r.proposedDueAt!.toISOString());
      const { dueAt, working } = confirmedSchedule;
      await assertNoConflict(db, r.recipientId, working, taskId);
      if (!taskId) {
        const task = await createTask(
          db,
          r.recipientOrganizationId,
          r.requesterId,
          {
            title: r.title,
            description: r.description,
            priority: "NORMAL",
            dueAt,
            assigneeIds: [r.recipientId],
            subTasks: [],
            calendarVisibility: "ORGANIZATION",
            blocksTime: true,
          },
        );
        taskId = task.id;
      } else {
        await db.organizationTask.update({
          where: { id: taskId },
          data: { dueAt },
        });
        await db.taskWorkingSlot.deleteMany({ where: { taskId } });
      }
      await db.taskWorkingSlot.createMany({
        data: working.map((s) => ({
          ...s,
          taskId: taskId!,
          userId: r.recipientId,
        })),
      });
    }
    if (status === "CANCELLED" && taskId) {
      const changed = await db.organizationTaskAssignee.updateMany({
        where: { taskId, status: { in: ["PENDING", "IN_PROGRESS"] } },
        data: { status: "CANCELLED" },
      });
      if (changed.count !== 1)
        throw new GroupError(409, "Ажлын төлөв өөрчлөгдсөн байна.");
      await db.taskWorkingSlot.deleteMany({ where: { taskId } });
    }
    const keptSlots =
      action === "DECLINE_CHANGE" && taskId
        ? await db.taskWorkingSlot.findMany({
            where: { taskId },
            orderBy: { startAt: "asc" },
          })
        : null;
    return db.scheduleRequest.update({
      where: { id: r.id },
      data: {
        status,
        taskId,
        ...(keptSlots
          ? {
              proposedSlots: slotJson(keptSlots),
              proposedDueAt: r.agreedDueAt!,
              proposedById: actorId,
            }
          : {}),
        ...(confirmedSchedule
          ? {
              agreedDueAt: confirmedSchedule.dueAt,
              proposedDueAt: confirmedSchedule.dueAt,
              proposedSlots: slotJson(confirmedSchedule.working),
              ...(action === "ACCEPT" &&
              (b.slots !== undefined || b.dueAt !== undefined)
                ? { proposedById: actorId }
                : {}),
            }
          : {}),
        version: { increment: 1 },
      },
    });
  });
}
export async function reviewRequestedWork(
  actorId: string,
  requestId: string,
  value: unknown,
) {
  const b = object(value),
    organizationId = text(b.organizationId);
  const stars = Number(b.performanceStars),
    productivity = Number(b.productivityPercent);
  if (
    !Number.isInteger(stars) ||
    stars < 1 ||
    stars > 5 ||
    !Number.isInteger(productivity) ||
    productivity < 0 ||
    productivity > 100
  )
    throw new GroupError(400, "Үнэлгээ 1–5, бүтээмж 0–100 байна.");
  return prisma.$transaction(async (db) => {
    await db.$queryRaw`SELECT id FROM "ScheduleRequest" WHERE id = ${requestId} FOR UPDATE`;
    const r = await db.scheduleRequest.findUnique({ where: { id: requestId } });
    if (!r || !r.taskId || r.status !== "CONFIRMED")
      throw new GroupError(409, "Батлагдсан хүсэлт олдсонгүй.");
    if ((await requestParty(db, actorId, organizationId, r)) !== "requester")
      throw new GroupError(403, "Үр дүнг хүсэлт гаргагч хүлээн авна.");
    await consent(db, r);
    const assignment = await db.organizationTaskAssignee.findFirst({
      where: { taskId: r.taskId, userId: r.recipientId },
      include: { evidenceImages: true },
    });
    if (!assignment || !assignment.evidenceImages.length)
      throw new GroupError(409, "Гүйцэтгэлийн зураг илгээгээгүй байна.");
    if (
      !(await approveTaskAssignment(db, assignment.id, actorId, {
        performanceStars: stars,
        productivityPercent: productivity,
        note: text(b.note, 1000, true) || null,
      }))
    )
      throw new GroupError(409, "Үр дүн өмнө шийдвэрлэгдсэн байна.");
    return r;
  });
}
