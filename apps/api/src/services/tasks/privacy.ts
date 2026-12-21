import type { Prisma } from "@mgl/database";

// Organization-wide reports and reminder broadcasts must never publish a
// private plan or the contents of a bilateral request to unrelated coworkers.
export const sharedTaskContentScope = {
  calendarVisibility: { not: "PRIVATE" },
  scheduleRequest: null,
} satisfies Prisma.OrganizationTaskWhereInput;

export function taskContentScope(
  actorId: string,
): Prisma.OrganizationTaskWhereInput {
  return {
    AND: [
      {
        OR: [
          { calendarVisibility: { not: "PRIVATE" } },
          { createdById: actorId },
        ],
      },
      {
        OR: [
          { scheduleRequest: null },
          {
            scheduleRequest: {
              is: { OR: [{ recipientId: actorId }, { requesterId: actorId }] },
            },
          },
        ],
      },
    ],
  };
}
