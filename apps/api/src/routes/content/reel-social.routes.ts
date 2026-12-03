import { Permission } from "@mgl/types";
import {
  Router,
  type Router as ExpressRouter,
  type Request,
  type RequestHandler,
} from "express";
import { rateLimit } from "express-rate-limit";
import {
  optionalAuth,
  requireAuth,
  requirePlatformPermission,
  type AuthPayload,
} from "../../middleware/auth";
import {
  reelSocialSummary,
  ReelSocialError,
} from "../../services/reel-social/access";
import {
  listReelComments,
  addReelComment,
  deleteReelComment,
} from "../../services/reel-social/comments";
import { shareReelToChat } from "../../services/reel-social/share";

import {
  reportReelContent,
  reportReasons,
  setReelUserBlock,
  listReelUserBlocks,
  listReelReports,
  reviewReelReport,
} from "../../services/reel-social/moderation";

interface Dependencies {
  admin: RequestHandler;
  report: typeof reportReelContent;
  block: typeof setReelUserBlock;
  blocks: typeof listReelUserBlocks;
  reports: typeof listReelReports;
  review: typeof reviewReelReport;
  optional: RequestHandler;
  authenticate: RequestHandler;
  summary: typeof reelSocialSummary;
  comments: typeof listReelComments;
  add: typeof addReelComment;
  remove: typeof deleteReelComment;
  share: typeof shareReelToChat;
}
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const user = (req: Request) =>
  (req as Request & { user?: AuthPayload }).user?.userId;

export function createReelSocialRouter(
  overrides: Partial<Dependencies> = {},
): ExpressRouter {
  const deps: Dependencies = {
    admin: requirePlatformPermission(Permission.MANAGE_SITE_CONTENT),
    report: reportReelContent,
    block: setReelUserBlock,
    blocks: listReelUserBlocks,
    reports: listReelReports,
    review: reviewReelReport,
    optional: optionalAuth,
    authenticate: requireAuth,
    summary: reelSocialSummary,
    comments: listReelComments,
    add: addReelComment,
    remove: deleteReelComment,
    share: shareReelToChat,
    ...overrides,
  };
  const router = Router();
  const limited = rateLimit({
    windowMs: 60_000,
    limit: 30,
    keyGenerator: (req) => user(req)!,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });
  const handle =
    (action: (req: Request) => Promise<unknown>): RequestHandler =>
    async (req, res) => {
      res.set("Cache-Control", "private, no-store");
      try {
        res.json(await action(req));
      } catch (error) {
        res.status(error instanceof ReelSocialError ? error.status : 500).json({
          message:
            error instanceof ReelSocialError
              ? error.message
              : "Хүсэлт амжилтгүй. Дахин оролдоорой.",
        });
      }
    };
  router.get(
    "/reels/:id/social",
    deps.optional,
    handle((req) => deps.summary(req.params.id, user(req))),
  );
  router.get(
    "/reels/:id/comments",
    deps.optional,
    handle((req) => {
      const cursor =
        typeof req.query.cursor === "string" ? req.query.cursor : undefined;
      if (cursor && !uuid.test(cursor))
        throw new ReelSocialError(400, "Сэтгэгдлийн хуудас буруу байна.");
      return deps.comments(req.params.id, user(req), cursor);
    }),
  );
  router.post(
    "/reels/:id/comments",
    deps.authenticate,
    limited,
    handle((req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (
        typeof body.commentId !== "string" ||
        !uuid.test(body.commentId) ||
        !text ||
        text.length > 1000
      )
        throw new ReelSocialError(400, "1–1000 тэмдэгттэй сэтгэгдэл бичээрэй.");
      return deps.add(req.params.id, user(req)!, body.commentId, text);
    }),
  );
  router.delete(
    "/reels/:id/comments/:commentId",
    deps.authenticate,
    handle((req) =>
      deps.remove(req.params.id, user(req)!, req.params.commentId),
    ),
  );
  router.post(
    "/reels/:id/share",
    deps.authenticate,
    limited,
    handle((req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (
        typeof body.shareId !== "string" ||
        !uuid.test(body.shareId) ||
        typeof body.conversationId !== "string" ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(body.conversationId)
      )
        throw new ReelSocialError(400, "Илгээх чатаа сонгоорой.");
      return deps.share(
        req.params.id,
        user(req)!,
        body.conversationId,
        body.shareId,
      );
    }),
  );
  router.post(
    "/reels/:id/reports",
    deps.authenticate,
    limited,
    handle((req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const reason = reportReasons.find((value) => value === body.reason);
      const details =
        typeof body.details === "string" ? body.details.trim() : "";
      if (
        !reason ||
        details.length > 1000 ||
        (body.commentId !== undefined &&
          (typeof body.commentId !== "string" || !uuid.test(body.commentId)))
      ) {
        throw new ReelSocialError(400, "Мэдээлэх шалтгаанаа сонгоно уу.");
      }
      return deps.report({
        reelId: req.params.id,
        reporterId: user(req)!,
        reason,
        details,
        commentId: body.commentId as string | undefined,
      });
    }),
  );
  router.get(
    "/me/reels/blocks",
    deps.authenticate,
    handle((req) => deps.blocks(user(req)!)),
  );
  router.put(
    "/me/reels/blocks/:userId",
    deps.authenticate,
    limited,
    handle((req) => {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(req.params.userId))
        throw new ReelSocialError(400, "Хэрэглэгчийн дугаар буруу байна.");
      return deps.block(user(req)!, req.params.userId, true);
    }),
  );
  router.delete(
    "/me/reels/blocks/:userId",
    deps.authenticate,
    handle((req) => deps.block(user(req)!, req.params.userId, false)),
  );
  router.get(
    "/admin/reels/reports",
    deps.authenticate,
    deps.admin,
    handle(() => deps.reports()),
  );
  router.patch(
    "/admin/reels/reports/:id",
    deps.authenticate,
    deps.admin,
    handle((req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (
        (body.status !== "RESOLVED" && body.status !== "DISMISSED") ||
        (body.removeContent !== undefined &&
          typeof body.removeContent !== "boolean")
      )
        throw new ReelSocialError(400, "Шийдвэрээ шалгана уу.");
      return deps.review(
        req.params.id,
        user(req)!,
        body.status,
        body.removeContent === true,
      );
    }),
  );
  return router;
}
