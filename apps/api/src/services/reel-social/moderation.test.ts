import assert from "node:assert/strict";
import { test } from "node:test";
import type { prisma, Prisma } from "@mgl/database";
import { publicReel, ReelSocialError } from "./access";
import { reportReelContent, setReelUserBlock } from "./moderation";
import { reelViewerAccess } from "../reel-viewer-access";

type CommentTarget = { id: string; reelId: string; userId: string };
function fakeDatabase({
  authorId = "author",
  comment,
  visible = true,
  targetUserExists = true,
}: {
  authorId?: string;
  comment?: CommentTarget;
  visible?: boolean;
  targetUserExists?: boolean;
} = {}) {
  const reports = new Map<
    string,
    Prisma.ReelContentReportUpsertArgs["create"]
  >();
  const reportRequests: Prisma.ReelContentReportUpsertArgs[] = [];
  const blockRequests: Prisma.ReelUserBlockUpsertArgs[] = [];
  const blocks = new Set<string>();
  const reelFilters: Prisma.ReelWhereInput[] = [];
  const commentFilters: Prisma.ReelInteractionWhereInput[] = [];
  const db = {
    reel: {
      findFirst: async (args: Prisma.ReelFindFirstArgs) => {
        reelFilters.push(args.where ?? {});
        return visible
          ? {
              id: "reel",
              authorId,
              title: "Clip",
              organizationId: null,
              likeCount: 0,
              commentCount: 1,
              shareCount: 0,
            }
          : null;
      },
    },
    reelInteraction: {
      findFirst: async (args: Prisma.ReelInteractionFindFirstArgs) => {
        commentFilters.push(args.where ?? {});
        const where = args.where;
        return comment &&
          where?.id === comment.id &&
          where.reelId === comment.reelId &&
          where.type === "COMMENT"
          ? { userId: comment.userId, metadata: { text: "Reported text" } }
          : null;
      },
    },
    reelContentReport: {
      upsert: async (args: Prisma.ReelContentReportUpsertArgs) => {
        reportRequests.push(args);
        const key = args.where.reporterId_targetKey;
        assert.ok(key);
        const id = `${key.reporterId}/${key.targetKey}`;
        if (!reports.has(id)) reports.set(id, args.create);
        return { id };
      },
    },
    user: {
      findFirst: async () => (targetUserExists ? { id: "target" } : null),
    },
    reelUserBlock: {
      upsert: async (args: Prisma.ReelUserBlockUpsertArgs) => {
        blockRequests.push(args);
        const key = args.where.blockerId_blockedUserId;
        assert.ok(key);
        blocks.add(`${key.blockerId}/${key.blockedUserId}`);
        return args.create;
      },
      deleteMany: async (args: Prisma.ReelUserBlockDeleteManyArgs) => {
        const removed = blocks.delete(
          `${args.where?.blockerId}/${args.where?.blockedUserId}`,
        );
        return { count: removed ? 1 : 0 };
      },
    },
  } as unknown as typeof prisma;
  return {
    db,
    reports,
    reportRequests,
    blocks,
    blockRequests,
    reelFilters,
    commentFilters,
  };
}

const input = {
  reelId: "reel",
  reporterId: "viewer",
  reason: "HARASSMENT" as const,
  details: "Please review",
};
const status = (expected: number) => (error: unknown) =>
  error instanceof ReelSocialError && error.status === expected;

test("reports bind comments to the supplied public reel and snapshot their author", async () => {
  const fake = fakeDatabase({
    comment: { id: "comment", reelId: "reel", userId: "commenter" },
  });
  await reportReelContent({ ...input, commentId: "comment" }, fake.db);
  assert.deepEqual(fake.commentFilters, [
    { id: "comment", reelId: "reel", type: "COMMENT" },
  ]);
  const create = fake.reportRequests[0]?.create;
  assert.ok(create);
  assert.equal(create.targetKey, "comment:comment");
  assert.equal(create.commentId, "comment");
  assert.deepEqual(create.contentSnapshot, {
    title: "Clip",
    authorId: "commenter",
    comment: { text: "Reported text" },
  });
});

test("a comment from another reel cannot be reported under a different target", async () => {
  const fake = fakeDatabase({
    comment: { id: "comment", reelId: "another-reel", userId: "commenter" },
  });
  await assert.rejects(
    reportReelContent({ ...input, commentId: "comment" }, fake.db),
    status(404),
  );
  assert.equal(fake.reports.size, 0);
});

test("self reel and comment reports are rejected without writes", async () => {
  const ownReel = fakeDatabase({ authorId: "viewer" });
  await assert.rejects(reportReelContent(input, ownReel.db), status(400));
  assert.equal(ownReel.reports.size, 0);
  const ownComment = fakeDatabase({
    comment: { id: "comment", reelId: "reel", userId: "viewer" },
  });
  await assert.rejects(
    reportReelContent({ ...input, commentId: "comment" }, ownComment.db),
    status(400),
  );
  assert.equal(ownComment.reports.size, 0);
});

test("report retries preserve the first report and remain scoped to reporter and target", async () => {
  const fake = fakeDatabase();
  const first = await reportReelContent(input, fake.db);
  const retry = await reportReelContent(
    { ...input, reason: "SPAM", details: "Retry" },
    fake.db,
  );
  assert.deepEqual(retry, first);
  assert.equal(fake.reports.size, 1);
  assert.equal(fake.reports.get(first.id)?.reason, "HARASSMENT");
  assert.deepEqual(fake.reportRequests[1]?.update, {});
  assert.deepEqual(fake.reportRequests[0]?.where, {
    reporterId_targetKey: { reporterId: "viewer", targetKey: "reel:reel" },
  });
  await reportReelContent({ ...input, reporterId: "second-viewer" }, fake.db);
  assert.equal(fake.reports.size, 2);
});

test("self block and unblock are rejected; missing users cannot be blocked", async () => {
  const fake = fakeDatabase({ targetUserExists: false });
  await assert.rejects(
    setReelUserBlock("viewer", "viewer", true, fake.db),
    status(400),
  );
  await assert.rejects(
    setReelUserBlock("viewer", "viewer", false, fake.db),
    status(400),
  );
  await assert.rejects(
    setReelUserBlock("viewer", "missing", true, fake.db),
    status(404),
  );
  assert.equal(fake.blockRequests.length, 0);
});

test("block and unblock retries are idempotent and isolated per blocker", async () => {
  const fake = fakeDatabase();
  await setReelUserBlock("viewer", "target", true, fake.db);
  await setReelUserBlock("viewer", "target", true, fake.db);
  assert.equal(fake.blocks.size, 1);
  assert.deepEqual(fake.blockRequests[1]?.update, {});
  await setReelUserBlock("other-viewer", "target", true, fake.db);
  await setReelUserBlock("viewer", "target", false, fake.db);
  await setReelUserBlock("viewer", "target", false, fake.db);
  assert.deepEqual([...fake.blocks], ["other-viewer/target"]);
});

test("public access applies blocked-author and publication checks to the database query", async () => {
  const fake = fakeDatabase({ visible: false });
  await assert.rejects(publicReel("reel", fake.db, "viewer"), status(404));
  assert.deepEqual(fake.reelFilters[0], {
    id: "reel",
    deletedAt: null,
    status: "READY",
    visibility: "PUBLIC",
    reviewStatus: "APPROVED",
    OR: [
      { authorId: null },
      { author: { reelBlockedBy: { none: { blockerId: "viewer" } } } },
    ],
  });
  assert.deepEqual(reelViewerAccess(), {});
});

test("non-public or blocked reels cannot produce reports", async () => {
  const fake = fakeDatabase({ visible: false });
  await assert.rejects(reportReelContent(input, fake.db), status(404));
  assert.equal(fake.reports.size, 0);
  assert.equal(fake.commentFilters.length, 0);
  assert.deepEqual(fake.reelFilters[0]?.OR, reelViewerAccess("viewer").OR);
});
