import { Router, type Router as ExpressRouter } from "express";
import { prisma, type Prisma } from "@mgl/database";
import { agreementRole, agreementSnapshot, agreementTemplates } from "../../services/soh/agreement-templates";
import { readEmailProfile, validEmail } from "../../services/soh/email";
import { object, SohError, text } from "../../services/soh/policy";
import { findSohResident } from "../../services/soh/residents";
import { lockUnits } from "../../services/soh/unit-billing";
import { associationFor, authOf, handler, limits, privateAssociation } from "./shared";

const router: ExpressRouter = Router();
const buildingAgreements = "/associations/:id/buildings/:buildingId/agreements";

const agreementFields = {
  id: true, householdId: true, buildingId: true, role: true,
  title: true, version: true, content: true, contentHash: true, acceptanceText: true,
  associationName: true, building: true, entrance: true, unitNumber: true, residentName: true,
  issuedAt: true, acceptedAt: true, revokedAt: true,
} satisfies Prisma.SohAgreementSelect;

type Agreement = Prisma.SohAgreementGetPayload<{ select: typeof agreementFields }>;

function agreementResponse(agreement: Agreement) {
  const status = agreement.acceptedAt ? "ACCEPTED" : agreement.revokedAt ? "REVOKED" : "PENDING";
  return { ...agreement, status };
}

async function buildingFor(associationId: string, id: string) {
  const building = await prisma.sohBuilding.findFirst({
    where: { id, associationId },
    select: { id: true, name: true, address: true },
  });
  if (!building) throw new SohError(404, "Байр олдсонгүй.");
  return building;
}

router.get(buildingAgreements, handler(async (req, res) => {
  const association = await associationFor(req);
  const building = await buildingFor(association.id, String(req.params.buildingId));
  const householdId = text(req.query, "householdId", 100, true) || undefined;
  const agreements = await prisma.sohAgreement.findMany({
    where: householdId
      ? { householdId, household: { associationId: association.id, buildingRecord: { id: building.id } } }
      : { buildingId: building.id },
    select: agreementFields,
    orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
  });
  return res.json({ agreements: agreements.map(agreementResponse), templates: agreementTemplates });
}));

router.post(buildingAgreements, limits(), handler(async (req, res) => {
  const association = await associationFor(req);
  const building = await buildingFor(association.id, String(req.params.buildingId));
  const issuerId = authOf(req).userId;
  const body = object(req.body);
  const householdId = text(body, "householdId", 100);
  const expectedUserId = text(body, "expectedUserId", 100);
  const identifier = text(body, "identifier", 254, true);
  const role = agreementRole(body.role);
  const templateVersion = text(body, "templateVersion", 40);
  const lookedUpUser = identifier ? await findSohResident(identifier) : null;
  if (lookedUpUser && lookedUpUser.id !== expectedUserId)
    throw new SohError(409, "Хэрэглэгчийн бүртгэл өөрчлөгдсөн байна. Дахин хайна уу.");

  const { agreement, created } = await prisma.$transaction(async (tx) => {
    await lockUnits(tx, association.id, [householdId]);
    const unit = await tx.sohHousehold.findFirst({
      where: { id: householdId, associationId: association.id, buildingRecord: { id: building.id }, archivedAt: null },
      select: {
        entrance: true, unitNumber: true, residentUserId: true, residentName: true,
        buildingRecord: { select: { name: true, address: true } },
      },
    });
    if (!unit) throw new SohError(404, "Энэ байрны идэвхтэй тоот олдсонгүй.");
    if (!lookedUpUser && unit.residentUserId !== expectedUserId)
      throw new SohError(409, "Тоотод холбогдсон хэрэглэгч өөрчлөгдсөн байна. Дахин сонгоно уу.");

    const [recipient, issuer] = await Promise.all([
      tx.user.findFirst({
        where: { id: expectedUserId, isActive: true, deletedAt: null },
        select: { profile: { select: { fullName: true } } },
      }),
      tx.user.findFirst({
        where: { id: issuerId, isActive: true, deletedAt: null },
        select: { profile: { select: { fullName: true } } },
      }),
    ]);
    if (!recipient) throw new SohError(404, "Гэрээ хүлээн авах бүртгэл олдсонгүй.");
    if (!issuer) throw new SohError(403, "Гэрээ илгээх эрхтэй бүртгэл олдсонгүй.");
    const issuerName = issuer.profile?.fullName.trim();
    if (!issuerName)
      throw new SohError(400, "Гэрээ илгээхээс өмнө профайлдаа нэрээ оруулна уу.");
    const residentName = recipient.profile?.fullName.trim() ||
      (expectedUserId === unit.residentUserId ? unit.residentName.trim() : "");
    if (!residentName)
      throw new SohError(400, "Гэрээ хүлээн авах хэрэглэгч профайлдаа нэрээ оруулна уу.");
    const snapshot = agreementSnapshot({
      role, householdId, buildingId: building.id, residentUserId: expectedUserId, issuedById: issuerId,
      issuerName, residentName,
      associationName: association.organization.name, associationTaxId: association.organization.taxId,
      associationPhone: association.organization.phone, address: unit.buildingRecord.address || association.address,
      building: unit.buildingRecord.name, entrance: unit.entrance, unitNumber: unit.unitNumber,
    });

    if (snapshot.version !== templateVersion)
      throw new SohError(409, "Гэрээний загвар шинэчлэгдсэн байна. Хуудсаа дахин нээнэ үү.");

    const recipientUnit = { householdId, residentUserId: expectedUserId };
    const pending = await tx.sohAgreement.findFirst({
      where: { ...recipientUnit, acceptedAt: null, revokedAt: null }, select: agreementFields,
    });
    if (pending) {
      if (pending.contentHash === snapshot.contentHash) return { agreement: pending, created: false };
      throw new SohError(409, "Энэ хэрэглэгчид тухайн тоотын хүлээгдэж буй гэрээ байна. Шинэ нөхцөл илгээхээс өмнө өмнөхийг цуцална уу.");
    }
    const accepted = await tx.sohAgreement.findFirst({
      where: { ...recipientUnit, acceptedAt: { not: null } },
      select: agreementFields,
      orderBy: [{ acceptedAt: "desc" }, { id: "desc" }],
    });
    if (accepted?.contentHash === snapshot.contentHash) return { agreement: accepted, created: false };

    const agreement = await tx.sohAgreement.create({ data: snapshot, select: agreementFields });
    return { agreement, created: true };
  });
  return res.status(created ? 201 : 200).json({ agreement: agreementResponse(agreement) });
}));

router.post(`${buildingAgreements}/:agreementId/revoke`, limits(), handler(async (req, res) => {
  const association = await associationFor(req);
  const building = await buildingFor(association.id, String(req.params.buildingId));
  const where = { id: String(req.params.agreementId), buildingId: building.id };
  const agreement = await prisma.$transaction(async (tx) => {
    await tx.sohAgreement.updateMany({
      where: { ...where, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date(), revokedById: authOf(req).userId },
    });
    const record = await tx.sohAgreement.findFirst({ where, select: agreementFields });
    if (!record) throw new SohError(404, "Гэрээ олдсонгүй.");
    if (record.acceptedAt) throw new SohError(409, "Зөвшөөрсөн гэрээний бүртгэл хадгалагдана.");
    return record;
  });
  return res.json({ agreement: agreementResponse(agreement) });
}));

router.get("/agreements", handler(async (req, res) => {
  const userId = authOf(req).userId;
  const profile = await readEmailProfile(userId);
  if (!profile.verified) throw new SohError(403, "Эхлээд имэйл хаягаа холбож баталгаажуулна уу.");
  const agreements = await prisma.sohAgreement.findMany({
    where: { residentUserId: userId },
    select: agreementFields,
    orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
  });
  return res.json({ agreements: agreements.map(agreementResponse) });
}));

router.post("/agreements/:agreementId/accept", limits(), handler(async (req, res) => {
  const userId = authOf(req).userId;
  const body = object(req.body);
  const contentHash = text(body, "contentHash", 64);
  if (body.accepted !== true || !/^[0-9a-f]{64}$/.test(contentHash))
    throw new SohError(400, "Гэрээтэй танилцаад зөвшөөрөх нүдийг тэмдэглэнэ үү.");

  const agreement = await prisma.$transaction(async (tx) => {
    const recipient = await tx.user.findFirst({
      where: { id: userId, isActive: true, deletedAt: null },
      select: { email: true, sohEmailVerification: { select: { email: true, verifiedAt: true } } },
    });
    const verification = recipient?.sohEmailVerification;
    if (!recipient || !verification?.verifiedAt || verification.email !== recipient.email || !validEmail(recipient.email))
      throw new SohError(403, "Эхлээд имэйл хаягаа холбож баталгаажуулна уу.");
    const where = { id: String(req.params.agreementId), residentUserId: userId };
    const current = await tx.sohAgreement.findFirst({
      where,
      select: { ...agreementFields, buildingRecord: { select: { associationId: true } } },
    });
    if (!current) throw new SohError(404, "Гэрээ олдсонгүй.");
    if (current.contentHash !== contentHash)
      throw new SohError(409, "Гэрээний хувилбарыг дахин нээгээд шалгана уу.");
    const { buildingRecord, ...saved } = current;
    if (saved.acceptedAt) return saved;
    if (current.revokedAt) throw new SohError(409, "СӨХ энэ гэрээний саналыг цуцалсан байна.");

    await lockUnits(tx, buildingRecord.associationId, [current.householdId]);
    await tx.sohAgreement.updateMany({
      where: {
        ...where, contentHash, acceptedAt: null, revokedAt: null,
        household: { archivedAt: null, buildingRecord: { id: current.buildingId } },
        buildingRecord: { association: privateAssociation },
        resident: {
          email: recipient.email, isActive: true, deletedAt: null,
          sohEmailVerification: { email: verification.email, verifiedAt: verification.verifiedAt },
        },
      },
      data: { acceptedAt: new Date(), acceptedEmailVerifiedAt: verification.verifiedAt },
    });
    const refreshed = await tx.sohAgreement.findFirstOrThrow({ where, select: agreementFields });
    if (!refreshed.acceptedAt)
      throw new SohError(409, "Гэрээ эсвэл бүртгэлийн төлөв өөрчлөгдсөн байна. Хуудсаа шинэчилнэ үү.");
    return refreshed;
  });
  return res.json({ agreement: agreementResponse(agreement) });
}));

export default router;
