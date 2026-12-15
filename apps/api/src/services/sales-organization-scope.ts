import type { Prisma } from "@mgl/database";

/** Managers omit memberId; representatives must supply their active membership. */
export function salesLocationScope(
  organizationId: string,
  memberId?: string,
): Prisma.SalesVisitLocationWhereInput {
  if (!organizationId.trim()) throw new Error("Sales organization is required");
  if (memberId !== undefined && !memberId.trim()) {
    throw new Error("Sales representative membership is required");
  }
  return {
    organizationId,
    isActive: true,
    ...(memberId !== undefined && { assignments: { some: { memberId } } }),
  };
}

export function salesVendorScope(
  organizationId: string,
  memberId?: string,
): Prisma.OrganizationWhereInput {
  return {
    deletedAt: null,
    status: "ACTIVE",
    representedSalesLocations: {
      some: salesLocationScope(organizationId, memberId),
    },
  };
}
