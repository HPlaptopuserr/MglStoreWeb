import { prisma, type Prisma } from "@mgl/database";
import { lockGroup } from "../organization-groups/access";
import {
  effectivePermissions,
  GroupError,
} from "../organization-groups/policy";
import { activeMember, membership } from "./access";

const shared = ["EMPLOYEES_VIEW", "PLANS_VIEW"] as const;
type Db = Prisma.TransactionClient;

// This directory grants access to names for a work request only. It does not
// grant a group role, direct assignment, or access to another company's calendar.
export async function peerLinks(
  db: Db,
  actorId: string,
  own: string,
  target?: { groupId: string; organizationId?: string },
) {
  const home = { organizationId: own, disconnectedAt: null };
  const links = await db.groupCompany.findMany({
    where: {
      organizationId: { not: own },
      ...target,
      disconnectedAt: null,
      organization: activeMember.organization,
      sharedPermissions: { hasEvery: [...shared] },
      group: { companies: { some: home } },
    },
    select: {
      id: true,
      groupId: true,
      organizationId: true,
      sharedPermissions: true,
      group: {
        select: {
          companies: { where: home, select: { sharedPermissions: true } },
          members: {
            where: { userId: actorId },
            select: {
              revokedAt: true,
              role: true,
              allCompanies: true,
              permissions: true,
              companyAccess: { select: { companyId: true, permissions: true } },
            },
          },
        },
      },
    },
    orderBy: { groupId: "asc" },
  });
  return links.filter((link) => {
    const member = link.group.members[0];
    if (member) {
      const granted = effectivePermissions(member, link);
      return !member.revokedAt && shared.every((p) => granted.includes(p));
    }
    return shared.every((p) =>
      link.group.companies[0]?.sharedPermissions.includes(p),
    );
  });
}

export async function requestAccess(
  db: Db,
  actorId: string,
  own: string,
  other: string,
  groupId?: string | null,
) {
  await membership(db, actorId, own);
  if (other === own) return;
  if (!groupId)
    throw new GroupError(403, "Холбоотой группийн зөвшөөрөл шаардлагатай.");
  await lockGroup(db, groupId);
  if (
    !(await peerLinks(db, actorId, own, { groupId, organizationId: other }))
      .length
  )
    throw new GroupError(
      403,
      "Энэ байгууллагад ажлын хүсэлт илгээх зөвшөөрөл алга.",
    );
}

export function requestPeers(
  actorId: string,
  own: string,
  search: string,
  cursor?: string,
  groupId?: string,
) {
  return prisma.$transaction(
    async (db) => {
      await membership(db, actorId, own);
      const links = await peerLinks(
        db,
        actorId,
        own,
        groupId ? { groupId } : undefined,
      );
      const groups = new Map<string, string>();
      for (const link of links)
        if (!groups.has(link.organizationId))
          groups.set(link.organizationId, link.groupId);
      const match = { contains: search, mode: "insensitive" } as const;
      const rows = await db.organizationMember.findMany({
        where: {
          ...activeMember,
          userId: { not: actorId },
          organizationId: { in: [own, ...groups.keys()] },
          ...(cursor ? { id: { gt: cursor } } : {}),
          ...(search
            ? {
                OR: [
                  { workforceDisplayName: match },
                  { workforceProfile: { fullName: match } },
                  { user: { profile: { fullName: match } } },
                  { organization: { name: match } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          userId: true,
          organizationId: true,
          workforceDisplayName: true,
          organization: { select: { name: true } },
          workforceProfile: { select: { fullName: true, jobTitle: true } },
          user: { select: { profile: { select: { fullName: true } } } },
        },
        orderBy: { id: "asc" },
        take: 31,
      });
      return {
        items: rows.slice(0, 30).map((p) => ({
          userId: p.userId,
          organizationId: p.organizationId,
          groupId: groups.get(p.organizationId) ?? null,
          companyName: p.organization.name,
          jobTitle: p.workforceProfile?.jobTitle ?? "",
          name:
            p.workforceProfile?.fullName ||
            p.workforceDisplayName ||
            p.user.profile?.fullName ||
            "Ажилтан",
        })),
        nextCursor: rows.length > 30 ? rows[29].id : null,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
