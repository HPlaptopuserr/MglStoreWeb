import type { Prisma } from "@mgl/database";
import { lockGroup } from "../organization-groups/access";
import { groupTaskAccess } from "../organization-groups/task-access";
import { GroupError } from "../organization-groups/policy";
export const activeMember = {
  isActive: true,
  deletedAt: null,
  user: { isActive: true, deletedAt: null },
  organization: {
    status: "ACTIVE" as const,
    deletedAt: null,
    businessTasksEnabled: true,
  },
};
export async function membership(
  db: Prisma.TransactionClient,
  userId: string,
  organizationId: string,
) {
  const member = await db.organizationMember.findFirst({
    where: { ...activeMember, userId, organizationId },
  });
  if (!member)
    throw new GroupError(403, "Энэ байгууллагад хандах эрхгүй байна.");
  return member;
}
export async function scheduleAccess(
  db: Prisma.TransactionClient,
  actorId: string,
  ownOrganizationId: string,
  organizationId: string,
  groupId?: string | null,
) {
  await membership(db, actorId, ownOrganizationId);
  if (ownOrganizationId === organizationId) return null;
  if (!groupId)
    throw new GroupError(403, "Холбоотой группийн зөвшөөрөл шаардлагатай.");
  await lockGroup(db, groupId);
  // The requesting company must still belong to the same consenting group.
  const own = await db.groupCompany.findFirst({
    where: { groupId, organizationId: ownOrganizationId, disconnectedAt: null },
  });
  if (!own)
    throw new GroupError(403, "Байгууллага энэ группт холбогдоогүй байна.");
  const grant = await groupTaskAccess(db, actorId, groupId, organizationId);
  if (!grant.permissions.includes("EMPLOYEES_VIEW"))
    throw new GroupError(403, "Ажилчдын хуваарь харах зөвшөөрөл алга.");
  return grant.company;
}
