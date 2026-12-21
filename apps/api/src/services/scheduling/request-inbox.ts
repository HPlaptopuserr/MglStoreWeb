import { prisma } from "@mgl/database";
import { activeMember, membership } from "./access";
import { peerLinks } from "./request-peers";
import { taskPayloadInclude, toTaskPayload } from "../tasks/payload";

const pageSize = 30;
const key = (a: string, b: string) => JSON.stringify([a, b]);

export function requestInbox(
  actorId: string,
  organizationId: string,
  cursor?: string,
) {
  return prisma.$transaction(
    async (db) => {
      await membership(db, actorId, organizationId);
      const rows = await db.scheduleRequest.findMany({
        where: {
          OR: [
            { requesterId: actorId, requesterOrganizationId: organizationId },
            { recipientId: actorId, recipientOrganizationId: organizationId },
          ],
        },
        include: {
          requesterOrganization: { select: { name: true } },
          recipientOrganization: { select: { name: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        take: pageSize + 1,
      });
      const page = rows.slice(0, pageSize);
      if (!page.length) return { requests: [], nextCursor: null };
      const members = await db.organizationMember.findMany({
        where: {
          ...activeMember,
          OR: page.flatMap((r) => [
            {
              organizationId: r.requesterOrganizationId,
              userId: r.requesterId,
            },
            {
              organizationId: r.recipientOrganizationId,
              userId: r.recipientId,
            },
          ]),
        },
        select: {
          organizationId: true,
          userId: true,
          workforceDisplayName: true,
          workforceProfile: { select: { fullName: true } },
          user: { select: { profile: { select: { fullName: true } } } },
        },
      });
      const names = new Map(
        members.map((m) => [
          key(m.organizationId, m.userId),
          m.workforceProfile?.fullName ||
            m.workforceDisplayName ||
            m.user.profile?.fullName,
        ]),
      );
      const hasExternalResult = page.some(
        (r) =>
          r.taskId &&
          r.requesterId === actorId &&
          r.recipientOrganizationId !== organizationId,
      );
      const links = hasExternalResult
        ? await peerLinks(db, actorId, organizationId)
        : [];
      const sharing = new Set(
        links.map((link) => key(link.groupId, link.organizationId)),
      );
      const taskIds = page.flatMap((r) => {
        if (!r.taskId) return [];
        if (
          r.recipientId === actorId &&
          r.recipientOrganizationId === organizationId
        )
          return [r.taskId];
        const sameCompany = r.recipientOrganizationId === organizationId;
        const consent =
          sameCompany ||
          (r.groupId && sharing.has(key(r.groupId, r.recipientOrganizationId)));
        return consent &&
          names.has(key(r.recipientOrganizationId, r.recipientId))
          ? [r.taskId]
          : [];
      });
      const results = taskIds.length
        ? await db.organizationTask.findMany({
            where: { id: { in: taskIds }, deletedAt: null },
            include: taskPayloadInclude,
          })
        : [];
      const byId = new Map(results.map((t) => [t.id, toTaskPayload(t)]));
      return {
        nextCursor: rows.length > pageSize ? page[page.length - 1].id : null,
        requests: page.map(
          ({
            fingerprint: _fingerprint,
            requesterOrganization,
            recipientOrganization,
            ...r
          }) => ({
            ...r,
            task: r.taskId ? (byId.get(r.taskId) ?? null) : null,
            requesterName:
              names.get(key(r.requesterOrganizationId, r.requesterId)) ||
              "Хүсэлт гаргагч",
            recipientName:
              names.get(key(r.recipientOrganizationId, r.recipientId)) ||
              "Гүйцэтгэгч",
            requesterCompanyName: requesterOrganization.name,
            recipientCompanyName: recipientOrganization.name,
          }),
        ),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
