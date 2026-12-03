import { prisma, type Prisma } from "@mgl/database";
export { reelViewerAccess } from "../reel-viewer-access";
import { publicReel, ReelSocialError } from "./access";

export const reportReasons = [
  "SPAM",
  "HARASSMENT",
  "VIOLENCE",
  "SEXUAL_CONTENT",
  "OTHER",
] as const;
export type ReportReason = (typeof reportReasons)[number];

export async function reportReelContent(
  input: {
    reelId: string;
    reporterId: string;
    commentId?: string;
    reason: ReportReason;
    details: string;
  },
  db: typeof prisma = prisma,
) {
  const reel = await publicReel(input.reelId, db, input.reporterId);
  const comment = input.commentId
    ? await db.reelInteraction.findFirst({
        where: { id: input.commentId, reelId: input.reelId, type: "COMMENT" },
        select: { userId: true, metadata: true },
      })
    : null;
  if (input.commentId && !comment)
    throw new ReelSocialError(404, "Сэтгэгдэл олдсонгүй.");
  if ((comment ? comment.userId : reel.authorId) === input.reporterId) {
    throw new ReelSocialError(400, "Өөрийн контентыг мэдээлэх боломжгүй.");
  }
  const targetKey = input.commentId
    ? `comment:${input.commentId}`
    : `reel:${input.reelId}`;
  const report = await db.reelContentReport.upsert({
    where: {
      reporterId_targetKey: { reporterId: input.reporterId, targetKey },
    },
    update: {},
    create: {
      reporterId: input.reporterId,
      reelId: input.reelId,
      commentId: input.commentId,
      targetKey,
      reason: input.reason,
      details: input.details,
      contentSnapshot: {
        title: reel.title,
        authorId: comment ? comment.userId : reel.authorId,
        ...(comment ? { comment: comment.metadata } : {}),
      } as Prisma.InputJsonObject,
    },
    select: { id: true },
  });
  return { id: report.id, ok: true };
}

export async function setReelUserBlock(
  blockerId: string,
  blockedUserId: string,
  blocked: boolean,
  db: typeof prisma = prisma,
) {
  if (blockerId === blockedUserId)
    throw new ReelSocialError(400, "Өөрийгөө хаах боломжгүй.");
  if (!blocked) {
    await db.reelUserBlock.deleteMany({ where: { blockerId, blockedUserId } });
    return { ok: true };
  }
  const user = await db.user.findFirst({
    where: { id: blockedUserId, deletedAt: null, isActive: true },
    select: { id: true },
  });
  if (!user) throw new ReelSocialError(404, "Хэрэглэгч олдсонгүй.");
  await db.reelUserBlock.upsert({
    where: { blockerId_blockedUserId: { blockerId, blockedUserId } },
    create: { blockerId, blockedUserId },
    update: {},
  });
  return { ok: true };
}

export async function listReelUserBlocks(blockerId: string) {
  const rows = await prisma.reelUserBlock.findMany({
    where: { blockerId },
    orderBy: [{ createdAt: "desc" }, { blockedUserId: "asc" }],
    select: {
      blockedUserId: true,
      blockedUser: { select: { profile: { select: { fullName: true } } } },
    },
  });
  return {
    items: rows.map((row) => ({
      userId: row.blockedUserId,
      name: row.blockedUser.profile?.fullName || "Хэрэглэгч",
    })),
  };
}

export async function listReelReports() {
  return {
    items: await prisma.reelContentReport.findMany({
      where: { status: "OPEN" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 100,
    }),
  };
}

/** Only the authenticated admin route can resolve reports or remove content. */
export async function reviewReelReport(
  id: string,
  reviewerId: string,
  status: "RESOLVED" | "DISMISSED",
  removeContent: boolean,
) {
  return prisma.$transaction(async (tx) => {
    const report = await tx.reelContentReport.findUnique({ where: { id } });
    if (!report) throw new ReelSocialError(404, "Мэдээлэл олдсонгүй.");
    if (removeContent && status !== "RESOLVED")
      throw new ReelSocialError(400, "Устгах шийдвэрийг баталгаажуулна уу.");
    if (removeContent) {
      // Same reel lock as comments/likes, so deletion cannot corrupt the counter.
      await tx.$queryRaw`SELECT id FROM "Reel" WHERE id = ${report.reelId} FOR UPDATE`;
      if (report.commentId) {
        const removed = await tx.reelInteraction.deleteMany({
          where: {
            id: report.commentId,
            reelId: report.reelId,
            type: "COMMENT",
          },
        });
        if (removed.count)
          await tx.reel.updateMany({
            where: { id: report.reelId, commentCount: { gt: 0 } },
            data: { commentCount: { decrement: 1 } },
          });
      } else {
        await tx.reel.update({
          where: { id: report.reelId },
          data: { deletedAt: new Date(), status: "ARCHIVED" },
        });
      }
    }
    await tx.reelContentReport.update({
      where: { id },
      data: { status, reviewedAt: new Date(), reviewedById: reviewerId },
    });
    return { ok: true };
  });
}
