import { Router, type Router as ExpressRouter } from "express";
import { rateLimit } from "express-rate-limit";
import jwt from "jsonwebtoken";
import { prisma, type Prisma } from "@mgl/database";
import { normalizePhoneNumber } from "../../utils/phone-number";
import {
  createVerifyMnSession,
  getVerifyMnSessionStatus,
  type VerifyMnSessionResponse,
  type VerifyMnStatusResponse,
} from "../../services/verify-mn.service";
import {
  STORE_REGISTRATION_SLUG,
  parseStoreLocation,
  record,
  registrationPhone,
  storeSummary,
} from "./store-owner-location";

type VerificationProvider = {
  createSession: (phone: string) => Promise<VerifyMnSessionResponse>;
  getStatus: (sessionId: string) => Promise<VerifyMnStatusResponse>;
};
const verification: VerificationProvider = {
  createSession: (phone) =>
    createVerifyMnSession(phone, {
      allowDevelopmentFallback: false,
      requireCallback: false,
    }),
  getStatus: (id) =>
    getVerifyMnSessionStatus(id, { allowDevelopmentFallback: false }),
};
const prefix = `/forms/${STORE_REGISTRATION_SLUG}`;
const audience = "store-owner-location";
function secret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === "production")
    throw new Error("JWT_SECRET is required");
  return "dev-secret-change-me";
}
function sign(payload: Record<string, string>, expiresIn: number) {
  return jwt.sign(payload, secret(), {
    algorithm: "HS256",
    audience,
    expiresIn,
  });
}
function readToken(value: unknown, purpose: string): jwt.JwtPayload | null {
  if (typeof value !== "string") return null;
  try {
    const payload = jwt.verify(value, secret(), {
      algorithms: ["HS256"],
      audience,
    });
    return typeof payload === "object" && payload.purpose === purpose
      ? payload
      : null;
  } catch {
    return null;
  }
}

export function createStoreOwnerLocationRouter(
  provider: VerificationProvider = verification,
): ExpressRouter {
  const router = Router();
  router.use(
    `${prefix}/location`,
    rateLimit({
      windowMs: 60_000,
      limit: 10,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    }),
  );

  router.get(`${prefix}/stores/map`, async (_req, res) => {
    try {
      const rows = await prisma.formResponse.findMany({
        where: { form: { slug: STORE_REGISTRATION_SLUG, isActive: true } },
        select: { id: true, data: true },
        orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
      });
      const stores = rows.flatMap((row) => {
        const store = storeSummary(row.id, row.data);
        if (!store) return [];
        const savedLocation =
          record(row.data) && record(row.data.storeLocation)
            ? row.data.storeLocation
            : null;
        const verifiedPhone = savedLocation?.verifiedPhone;
        const location =
          store.location?.publishConsent &&
          typeof verifiedPhone === "string" &&
          /^\d{8}$/.test(verifiedPhone) &&
          verifiedPhone === registrationPhone(row.data)
            ? store.location
            : null;
        return [
          {
            id: store.id,
            name: store.name,
            address: location?.address ?? "",
            lat: location?.lat ?? null,
            lng: location?.lng ?? null,
            profileHref: null,
            organization: { id: store.id, name: store.number, slug: "" },
          },
        ];
      });
      res.setHeader("Cache-Control", "no-store");
      return res.json(stores);
    } catch {
      return res
        .status(500)
        .json({ message: "Дэлгүүрүүдийг ачаалж чадсангүй." });
    }
  });

  router.post(`${prefix}/location/start`, async (req, res) => {
    const phone =
      typeof req.body?.phone === "string"
        ? normalizePhoneNumber(req.body.phone)
        : null;
    if (!phone || !/^\d{8}$/.test(phone))
      return res
        .status(400)
        .json({ message: "8 оронтой утасны дугаар оруулна уу." });
    try {
      // Never disclose registrations until this phone has been verified.
      const session = await provider.createSession(phone);
      const challengeToken = sign(
        { purpose: "verify", phone, sessionId: session.sessionId },
        600,
      );
      res.setHeader("Cache-Control", "no-store");
      return res.json({ session, challengeToken });
    } catch {
      return res.status(503).json({
        message: "Баталгаажуулалт эхлүүлэх боломжгүй байна. Дахин оролдоно уу.",
      });
    }
  });

  router.post(`${prefix}/location/verify`, async (req, res) => {
    const challenge = readToken(req.body?.challengeToken, "verify");
    if (
      !challenge ||
      typeof challenge.phone !== "string" ||
      typeof challenge.sessionId !== "string"
    ) {
      return res.status(401).json({
        message: "Баталгаажуулах хугацаа дууссан. Дахин эхлүүлнэ үү.",
      });
    }
    try {
      const status = await provider.getStatus(challenge.sessionId);
      if (
        status.sessionStatus !== "VERIFIED" ||
        normalizePhoneNumber(status.phone) !== challenge.phone
      ) {
        return res.status(403).json({
          message:
            "Утас хараахан баталгаажаагүй байна. SMS илгээгээд дахин шалгана уу.",
        });
      }
      // Legacy form values may contain spaces, +976, and punctuation.
      const rows = await prisma.formResponse.findMany({
        where: { form: { slug: STORE_REGISTRATION_SLUG, isActive: true } },
        select: { id: true, data: true },
        orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
      });
      const stores = rows.flatMap((row) => {
        if (registrationPhone(row.data) !== challenge.phone) return [];
        const store = storeSummary(row.id, row.data);
        return store
          ? [
              {
                ...store,
                editToken: sign(
                  {
                    purpose: "edit",
                    responseId: row.id,
                    phone: challenge.phone,
                  },
                  1800,
                ),
              },
            ]
          : [];
      });
      res.setHeader("Cache-Control", "no-store");
      return res.json({ stores });
    } catch {
      return res
        .status(503)
        .json({ message: "Бүртгэлээ ачаалж чадсангүй. Дахин оролдоно уу." });
    }
  });

  router.put(`${prefix}/location/:id`, async (req, res) => {
    const bearer = req.headers.authorization?.split(" ");
    const token =
      bearer?.[0] === "Bearer" ? readToken(bearer[1], "edit") : null;
    if (
      !token ||
      token.responseId !== req.params.id ||
      typeof token.phone !== "string"
    ) {
      return res
        .status(401)
        .json({ message: "Засах эрх дууссан. Утсаа дахин баталгаажуулна уу." });
    }
    const location = parseStoreLocation(req.body?.location);
    if (!location)
      return res.status(400).json({
        message: "Монгол дахь дэлгүүрийн байршил, хаягаа зөв оруулна уу.",
      });
    try {
      await prisma.$transaction(async (tx) => {
        const existing = await tx.formResponse.findFirst({
          where: {
            id: req.params.id,
            form: { slug: STORE_REGISTRATION_SLUG, isActive: true },
          },
          select: { id: true, data: true },
        });
        if (
          !existing ||
          !record(existing.data) ||
          registrationPhone(existing.data) !== token.phone
        ) {
          throw new Error("OWNERSHIP");
        }
        // Only location fields can change; never accept client-supplied form answers/ownership.
        const data: Prisma.InputJsonObject = {
          ...existing.data,
          storeLocation: {
            ...location,
            verifiedPhone: token.phone,
            updatedAt: new Date().toISOString(),
          },
        };
        await tx.formResponse.update({
          where: { id: existing.id },
          data: { data },
        });
      });
      res.setHeader("Cache-Control", "no-store");
      return res.json({ success: true, location });
    } catch (cause) {
      return res
        .status(
          cause instanceof Error && cause.message === "OWNERSHIP" ? 403 : 500,
        )
        .json({
          message:
            cause instanceof Error && cause.message === "OWNERSHIP"
              ? "Зөвхөн өөрийн дэлгүүрийн байршлыг засах боломжтой."
              : "Байршлыг хадгалж чадсангүй. Дахин оролдоно уу.",
        });
    }
  });
  return router;
}
