import { type Router as ExpressRouter, type Request } from "express";
import { prisma } from "@mgl/database";
import { requireAuth, type AuthPayload } from "../../middleware/auth";
import { SohError } from "../../services/soh/policy";
import { checkPayment } from "../../services/soh/payment";
import { verifySohWebSession } from "../../services/soh/web-session";
import { authOf, limits, handler } from "./shared";

export function registerAuth(router: ExpressRouter) {
  router.all(
    "/minu/callback",
    limits(),
    handler(async (req, res) => {
      const id =
        typeof req.query.paymentId === "string" ? req.query.paymentId : "";
      if (!/^[0-9a-f-]{36}$/i.test(id))
        throw new SohError(400, "Нэхэмжлэлийн дугаар буруу байна.");
      // The untrusted callback body never marks an invoice paid; Minu must verify it.
      await checkPayment(id);
      return res.json({ received: true });
    }),
  );

  router.use(
    handler(async (req, res, next) => {
      const embedded = verifySohWebSession(req.get("authorization"));
      if (!embedded) return requireAuth(req, res, next);

      const residentRequest =
        (req.method === "GET" && /^\/(?:resident(?:\/homes\/search)?|profile|agreements)\/?$/.test(req.path)) ||
        (req.method === "POST" &&
          /^\/(?:join|resident\/homes\/(?:start|verify|link)|email\/(?:code|verify)|charges\/[^/]+\/pay|households\/[^/]+\/pay-balance|payments\/[^/]+\/check|agreements\/[^/]+\/accept)\/?$/.test(req.path));
      if (!residentRequest) throw new SohError(403, "Удирдлагын хэсгийг web дээр нээнэ үү.");

      const session = await prisma.userSession.findFirst({
        where: {
          id: embedded.mobileSessionId,
          userId: embedded.userId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          user: { isActive: true, deletedAt: null },
        },
        select: { user: { select: { email: true } } },
      });
      if (!session) throw new SohError(401, "Дахин нэвтэрнэ үү.");
      (req as Request & { user: AuthPayload }).user = {
        userId: embedded.userId,
        role: "USER",
        email: session.user.email,
      };
      return next();
    }),
    handler(async (req, res, next) => {
      const active = await prisma.user.count({
        where: { id: authOf(req).userId, isActive: true, deletedAt: null },
      });
      if (!active) throw new SohError(401, "Дахин нэвтэрнэ үү.");
      res.setHeader("Cache-Control", "private, no-store");
      next();
    }),
  );
}
