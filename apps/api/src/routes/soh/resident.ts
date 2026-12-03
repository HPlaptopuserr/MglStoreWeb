import { Router, type Router as ExpressRouter } from "express";
import { prisma } from "@mgl/database";
import { SohError, object, text, validAssociationPhone, inviteHash } from "../../services/soh/policy";
import { readEmailProfile, sendEmailCode, verifyEmailCode } from "../../services/soh/email";
import { authOf, privateAssociation, limits, handler } from "./shared";

const router: ExpressRouter = Router();

router.get(
  "/profile",
  handler(async (req, res) =>
    res.json(await readEmailProfile(authOf(req).userId)),
  ),
);

router.post(
  "/email/code",
  limits(),
  handler(async (req, res) => {
    await sendEmailCode(
      authOf(req).userId,
      text(object(req.body), "email", 254),
    );
    return res.json({ message: "Баталгаажуулах код имэйлд илгээгдлээ." });
  }),
);

router.post(
  "/email/verify",
  limits(),
  handler(async (req, res) => {
    await verifyEmailCode(
      authOf(req).userId,
      text(object(req.body), "code", 6),
    );
    return res.json(await readEmailProfile(authOf(req).userId));
  }),
);

router.post(
  "/join",
  limits(),
  handler(async (req, res) => {
    const userId = authOf(req).userId;
    const profile = await readEmailProfile(userId);
    if (!profile.verified)
      throw new SohError(403, "Эхлээд имэйл хаягаа холбож баталгаажуулна уу.");
    const code = text(object(req.body), "code", 100);
    const updated = await prisma.sohHousehold.updateMany({
      where: {
        inviteHash: inviteHash(code),
        inviteExpiresAt: { gt: new Date() },
        residentUserId: null,
        archivedAt: null,
        association: privateAssociation,
      },
      data: { residentUserId: userId, residentLinkedAt: new Date(), inviteHash: null, inviteExpiresAt: null },
    });
    if (!updated.count)
      throw new SohError(
        400,
        "Урилгын код буруу, ашиглагдсан эсвэл хугацаа дууссан байна.",
      );
    return res.json({ joined: true });
  }),
);

router.get(
  "/resident",
  handler(async (req, res) => {
    const userId = authOf(req).userId;
    const profile = await readEmailProfile(userId);
    if (!profile.verified) return res.json({ profile, households: [] });
    const households = await prisma.sohHousehold.findMany({
      where: { residentUserId: userId, association: privateAssociation },
      select: {
        id: true,
        building: true,
        entrance: true,
        floor: true,
        unitNumber: true,
        buildingRecord: { select: { address: true } },
        residentLinkedAt: true,
        association: {
          select: { organization: { select: { name: true, phone: true } } },
        },
        charges: {
          where: { voidedAt: null },
          select: {
            id: true,
            period: true,
            kind: true,
            title: true,
            amount: true,
            serviceItems: true,
            dueAt: true,
            paidAt: true,
          },
          orderBy: { period: "desc" },
        },
      },
    });
    return res.json({
      profile,
      households: households.map(({ residentLinkedAt, charges, association, buildingRecord, ...household }) => ({
        ...household,
        address: buildingRecord.address,
        association: { organization: {
          ...association.organization,
          phone: association.organization.phone && validAssociationPhone(association.organization.phone)
            ? association.organization.phone : null,
        } },
        charges: charges.filter(({ paidAt }) => !paidAt || (residentLinkedAt && paidAt >= residentLinkedAt)),
      })),
    });
  }),
);

export default router;
