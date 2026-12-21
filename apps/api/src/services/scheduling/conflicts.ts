import type { Prisma } from "@mgl/database";
import { GroupError } from "../organization-groups/policy";
import type { Slot } from "./policy";
export async function lockPerson(db: Prisma.TransactionClient, userId: string) {
  // All slot writers use this lock, including self plans and accepted requests.
  await db.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
}
export async function assertNoConflict(
  db: Prisma.TransactionClient,
  userId: string,
  working: Slot[],
  exceptTaskId?: string | null,
) {
  for (const s of working) {
    const conflict = await db.taskWorkingSlot.findFirst({
      where: {
        userId,
        startAt: { lt: s.endAt },
        endAt: { gt: s.startAt },
        ...(exceptTaskId ? { taskId: { not: exceptTaskId } } : {}),
        task: {
          deletedAt: null,
          blocksTime: true,
          assignees: {
            some: {
              userId,
              status: { in: ["PENDING", "IN_PROGRESS", "PENDING_REVIEW"] },
            },
          },
        },
      },
      select: { id: true },
    });
    const leave = await db.workforceRequest.findFirst({
      where: {
        userId,
        state: "APPROVED",
        kind: { in: ["LEAVE", "SICK", "VACATION"] },
        from: { lt: s.endAt },
        to: { gt: s.startAt },
      },
      select: { id: true },
    });
    if (conflict || leave)
      throw new GroupError(
        409,
        "Сонгосон цагт батлагдсан ажил эсвэл чөлөө давхцаж байна. Өөр цаг сонгоно уу.",
      );
  }
}
