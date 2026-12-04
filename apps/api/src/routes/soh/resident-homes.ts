import { createHmac } from "node:crypto";
import { Router, type Router as ExpressRouter } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@mgl/database";
import { createVerifyMnSession, getVerifyMnSessionStatus } from "../../services/verify-mn.service";
import { SohError, object, text } from "../../services/soh/policy";
import { normalizePhoneNumber } from "../../utils/phone-number";
import { authOf, handler, limits, privateAssociation } from "./shared";

const router: ExpressRouter = Router();
const providerOptions = { allowDevelopmentFallback: false, requireCallback: false };
const audience = "mgl-soh-home-phone";

function signingKey() {
  return createHmac("sha256", process.env.JWT_SECRET || "dev-secret-change-me")
    .update(audience).digest();
}

function signedProof(input: object, expiresAt: number) {
  return jwt.sign({ ...input, exp: Math.floor(expiresAt / 1000) }, signingKey(), { audience });
}

function readProof(token: string, userId: string) {
  try {
    const proof = jwt.verify(token, signingKey(), { audience, algorithms: ["HS256"] });
    if (
      typeof proof !== "string" && proof.sub === userId &&
      typeof proof.associationId === "string" && typeof proof.phone === "string" &&
      typeof proof.sessionId === "string" && typeof proof.exp === "number"
    ) {
      return {
        phone: proof.phone, associationId: proof.associationId, sessionId: proof.sessionId,
        exp: proof.exp, confirmed: proof.confirmed === true,
      };
    }
  } catch {
    // Expired or invalid proof is handled uniformly.
  }
  throw new SohError(410, "Баталгаажуулах хугацаа дууссан. Дахин эхлүүлнэ үү.");
}

function availableHomes(associationId: string, phone: string) {
  return {
    associationId,
    association: privateAssociation,
    phone: { in: [phone, `976${phone}`, `+976${phone}`] },
    residentUserId: null,
    residentLinkedAt: null,
    archivedAt: null,
  };
}

router.get("/resident/homes/search", limits(), handler(async (req, res) => {
  const query = text(req.query, "q", 100);
  if (query.length < 2) throw new SohError(400, "СӨХ-ийн нэрээс дор хаяж 2 тэмдэгт оруулна уу.");
  const matches = await prisma.sohAssociation.findMany({
    where: { AND: [privateAssociation, { organization: {
      name: { contains: query.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" },
    } }] },
    select: { id: true, organization: { select: { name: true } } },
    orderBy: [{ organization: { name: "asc" } }, { id: "asc" }],
    take: 20,
  });
  return res.json({ associations: matches.map(({ id, organization }) => ({ id, name: organization.name })) });
}));

router.post("/resident/homes/start", limits(), handler(async (req, res) => {
  const userId = authOf(req).userId;
  const associationId = text(object(req.body), "associationId", 100);
  const profile = await prisma.profile.findUnique({ where: { userId }, select: { phoneNumber: true } });
  const phone = normalizePhoneNumber(profile?.phoneNumber);
  if (!phone || !/^\d{8}$/.test(phone))
    throw new SohError(400, "MGL Store профайлдаа утасны дугаараа оруулаад дахин оролдоно уу.");
  const association = await prisma.sohAssociation.findFirst({
    where: { id: associationId, ...privateAssociation }, select: { id: true },
  });
  if (!association) throw new SohError(404, "СӨХ олдсонгүй.");

  const session = await createVerifyMnSession(phone, providerOptions).catch(() => {
    throw new SohError(503, "Утас баталгаажуулах үйлчилгээнд холбогдож чадсангүй.");
  });
  const expiresAt = Math.min(Date.parse(session.expiresAt), Date.now() + 300_000);
  if (normalizePhoneNumber(session.phone) !== phone || !Number.isFinite(expiresAt) || expiresAt <= Date.now())
    throw new SohError(502, "Утас баталгаажуулах мэдээлэл буруу байна.");

  const proof = signedProof({ sub: userId, associationId, phone, sessionId: session.sessionId }, expiresAt);
  return res.json({ proof, smsUri: session.smsUri, shortcode: session.shortcode, text: session.text });
}));

router.post("/resident/homes/verify", limits(), handler(async (req, res) => {
  const userId = authOf(req).userId;
  const { confirmed, exp, ...proof } = readProof(text(object(req.body), "proof", 2048), userId);
  if (confirmed) throw new SohError(400, "Утас аль хэдийн баталгаажсан байна.");
  const status = await getVerifyMnSessionStatus(proof.sessionId, providerOptions).catch(() => {
    throw new SohError(503, "Утасны баталгаажуулалтыг шалгаж чадсангүй.");
  });
  if (status.sessionStatus === "PENDING")
    throw new SohError(409, "SMS хараахан ирээгүй байна. Илгээгээд дахин шалгана уу.");
  // Verify.mn status omits the phone. The signed proof binds the session
  // created for the exact phone returned by the provider at the start.
  const verifiedAt = Date.parse(status.verifiedAt ?? "");
  if (status.sessionStatus !== "VERIFIED" || !Number.isFinite(verifiedAt) ||
      verifiedAt >= (exp + 1) * 1000 ||
      (status.phone && normalizePhoneNumber(status.phone) !== proof.phone))
    throw new SohError(410, "Утасны баталгаажуулалт дууссан эсвэл дугаар таарсангүй.");

  const homes = await prisma.sohHousehold.findMany({
    where: availableHomes(proof.associationId, proof.phone),
    select: { id: true, building: true, entrance: true, unitNumber: true },
    orderBy: [{ building: "asc" }, { entrance: "asc" }, { unitNumber: "asc" }],
  });
  const claim = signedProof({ ...proof, sub: userId, confirmed: true }, exp * 1000);
  return res.json({ homes, claim });
}));

router.post("/resident/homes/link", limits(), handler(async (req, res) => {
  const userId = authOf(req).userId;
  const body = object(req.body);
  const id = text(body, "householdId", 100);
  const proof = readProof(text(body, "claim", 2048), userId);
  if (!proof.confirmed) throw new SohError(403, "Утасны дугаараа баталгаажуулна уу.");
  const linked = await prisma.sohHousehold.updateMany({
    where: { id, ...availableHomes(proof.associationId, proof.phone) },
    data: { residentUserId: userId, residentLinkedAt: new Date(), inviteHash: null, inviteExpiresAt: null },
  });
  if (!linked.count) {
    const existing = await prisma.sohHousehold.count({
      where: { id, associationId: proof.associationId, residentUserId: userId, archivedAt: null, association: privateAssociation },
    });
    if (!existing) throw new SohError(404, "Холбох боломжтой тоот олдсонгүй.");
  }
  return res.json({ joined: true });
}));

export default router;
