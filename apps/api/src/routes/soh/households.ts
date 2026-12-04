import { Router, type Router as ExpressRouter } from "express";
import { prisma, type Prisma } from "@mgl/database";
import { SohError, object, text, parseHousehold, parseUnitLocation, inviteHash, newInvite } from "../../services/soh/policy";
import { findSohResident, maskedResident, residentIdentity } from "../../services/soh/residents";
import { prepareHouseholdImport } from "../../services/soh/household-import";
import { bulkUpdateUnits, lockUnits } from "../../services/soh/unit-billing";
import { limits, handler, associationFor } from "./shared";

const router: ExpressRouter = Router();

async function selectedResident(body: Record<string, unknown>) {
  if (body.residentAccount === undefined) return null;
  const selection = object(body.residentAccount);
  const resident = await findSohResident(text(selection, "identifier", 254));
  if (resident.id !== text(selection, "id", 100))
    throw new SohError(409, "Хэрэглэгчийн бүртгэл өөрчлөгдсөн байна. Дахин хайна уу.");
  return resident.id;
}

function residentLink(userId: string) {
  return {
    residentUserId: userId,
    residentLinkedAt: new Date(),
    inviteHash: null,
    inviteExpiresAt: null,
  };
}


// Callers hold the household row lock so primary assignment and membership are serialized.
async function linkAccount(tx: Prisma.TransactionClient, id: string, userId: string, residentName?: string) {
  const unit = await tx.sohHousehold.findFirst({
    where: { id, archivedAt: null },
    select: { residentUserId: true, residentName: true },
  });
  if (!unit) throw new SohError(404, "Идэвхтэй тоот олдсонгүй.");
  const key = { householdId: id, userId };
  const member = await tx.sohHouseholdMember.findUnique({ where: { householdId_userId: key } });
  if (unit.residentUserId === userId || (unit.residentUserId && member))
    throw new SohError(409, "Энэ хэрэглэгч тухайн тоотод аль хэдийн холбогдсон байна.");
  if (unit.residentUserId) {
    await tx.sohHouseholdMember.create({ data: key });
  } else {
    if (member) await tx.sohHouseholdMember.delete({ where: { householdId_userId: key } });
    await tx.sohHousehold.update({
      where: { id },
      data: {
        ...residentLink(userId),
        residentLinkedAt: member?.linkedAt ?? new Date(),
        residentName: residentName || unit.residentName,
      },
    });
  }
}

async function lockUnitForEdit(
  tx: Prisma.TransactionClient,
  associationId: string,
  id: string,
  location: { building: string; entrance: string; unitNumber: string },
) {
  await lockUnits(tx, associationId, [id]);
  const unit = await tx.sohHousehold.findFirst({
    where: { id, associationId },
    select: { building: true, entrance: true, unitNumber: true },
  });
  if (!unit) throw new SohError(404, "Тоот олдсонгүй.");
  if (unit.building !== location.building || unit.entrance !== location.entrance || unit.unitNumber !== location.unitNumber) {
    const pending = await tx.sohAgreement.findFirst({
      where: { householdId: id, acceptedAt: null, revokedAt: null },
      select: { id: true },
    });
    if (pending) throw new SohError(409, "Хүлээгдэж буй гэрээг цуцалсны дараа хаяг, тоотыг засна уу.");
  }
}

router.post(
  "/associations/:id/users/lookup",
  limits(),
  handler(async (req, res) => {
    await associationFor(req);
    const user = await findSohResident(text(object(req.body), "identifier", 254));
    return res.json({ user: maskedResident(user) });
  }),
);

router.get(
  "/associations/:id/households",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const households = await prisma.sohHousehold.findMany({
      where: { associationId: association.id, archivedAt: req.query.archived === "1" ? { not: null } : null },
      select: {
        id: true,
        building: true,
        entrance: true,
        unitNumber: true,
        floor: true,
        residentName: true,
        phone: true,
        monthlyFee: true,
        isActive: true,
        residentUserId: true,
        residentLinkedAt: true,
        archivedAt: true,
        resident: {
          select: {
            email: true,
            sohEmailVerification: { select: { email: true, verifiedAt: true } },
          },
        },
      },
      orderBy: [{ building: "asc" }, { unitNumber: "asc" }],
    });
    return res.json({
      households: households.map((unit) => ({
        ...unit,
        monthlyFee: association.defaultMonthlyFee ?? unit.monthlyFee,
      })),
    });
  }),
);

router.post(
  "/associations/:id/households/import",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const dryRun = req.query.dryRun;
    if (dryRun !== "1" && dryRun !== "0")
      throw new SohError(400, "Импортын төлөвийг сонгоно уу.");
    const result = await prepareHouseholdImport(association.id, object(req.body).csv);
    const summary = { valid: result.rows.length, errors: result.errors, imported: 0 };
    if (dryRun === "1") return res.json(summary);
    if (result.errors.length) return res.status(400).json(summary);
    const saved = await prisma.sohHousehold.createMany({ data: result.rows });
    return res.status(201).json({ ...summary, imported: saved.count });
  }),
);

router.post(
  "/associations/:id/households",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const body = object(req.body);
    const data = parseHousehold(body, association.defaultMonthlyFee?.toString());
    const residentUserId = await selectedResident(body);
    const invite = residentUserId ? null : newInvite();
    const household = await prisma.$transaction(async (tx) => {
      await tx.sohBuilding.createMany({
        data: { associationId: association.id, name: data.building },
        skipDuplicates: true,
      });
      return tx.sohHousehold.create({
        data: {
          ...data,
          associationId: association.id,
          ...(residentUserId ? residentLink(residentUserId) : {
            inviteHash: invite?.hash,
            inviteExpiresAt: invite?.expiresAt,
          }),
        },
        select: { id: true },
      });
    });
    return res.status(201).json({
      ...household,
      inviteCode: invite?.code,
      expiresAt: invite?.expiresAt,
    });
  }),
);

router.patch(
  "/associations/:id/households/bulk",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    return res.json(await bulkUpdateUnits(association.id, req.body, association.defaultMonthlyFee));
  }),
);

router.delete(
  "/associations/:id/households/:householdId",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const id = String(req.params.householdId);
    await prisma.$transaction(async (tx) => {
      const [unit] = await lockUnits(tx, association.id, [id]);
      if (!unit) throw new SohError(404, "Тоот олдсонгүй.");
      const removed = await tx.sohHousehold.deleteMany({
        where: { id, associationId: association.id, charges: { none: {} }, agreements: { none: {} } },
      });
      if (!removed.count)
        throw new SohError(409, "Нэхэмжлэл эсвэл гэрээний түүхтэй тоотыг архивлана уу.");
    });
    return res.json({ deleted: true });
  }),
);

for (const action of ["archive", "restore"] as const) {
  router.post(
    `/associations/:id/households/:householdId/${action}`,
    limits(),
    handler(async (req, res) => {
      const association = await associationFor(req);
      const id = String(req.params.householdId);
      const record = await prisma.$transaction(async (tx) => {
        const [unit] = await lockUnits(tx, association.id, [id]);
        if (!unit) throw new SohError(404, "Тоот олдсонгүй.");
        const where = { id, associationId: association.id };
        await tx.sohHousehold.updateMany({
          where: { ...where, archivedAt: action === "archive" ? null : { not: null } },
          data: action === "archive"
            ? { archivedAt: new Date(), inviteHash: null, inviteExpiresAt: null }
            : { archivedAt: null },
        });
        return tx.sohHousehold.findUniqueOrThrow({ where: { id }, select: { archivedAt: true } });
      });
      return res.json({ updated: true, archivedAt: record.archivedAt });
    }),
  );
}

router.patch(
  "/associations/:id/households/:householdId/location",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const id = String(req.params.householdId);
    const body = object(req.body);
    const buildingId = text(body, "buildingId", 100);
    const location = parseUnitLocation(body);
    await prisma.$transaction(async (tx) => {
      const building = await tx.sohBuilding.findFirst({
        where: { id: buildingId, associationId: association.id },
        select: { name: true },
      });
      if (!building) throw new SohError(404, "Сонгосон байр олдсонгүй.");
      const data = { ...location, building: building.name };
      await lockUnitForEdit(tx, association.id, id, data);
      await tx.sohHousehold.update({ where: { id }, data });
    });
    return res.json({ updated: true });
  }),
);

router.patch(
  "/associations/:id/households/:householdId",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const body = object(req.body);
    const data = parseHousehold(body, association.defaultMonthlyFee?.toString());
    const residentUserId = await selectedResident(body);
    const id = String(req.params.householdId);
    await prisma.$transaction(async (tx) => {
      await lockUnitForEdit(tx, association.id, id, data);
      await tx.sohBuilding.createMany({
        data: { associationId: association.id, name: data.building },
        skipDuplicates: true,
      });
      const updated = await tx.sohHousehold.updateMany({
        where: {
          id,
          associationId: association.id,
        },
        data: {
          ...data,
          monthlyFee: association.defaultMonthlyFee === null ? data.monthlyFee : undefined,
          isActive: body.isActive === undefined && data.monthlyFee !== "0" ? undefined : data.isActive,
        },
      });
      if (!updated.count) throw new SohError(404, "Айл олдсонгүй.");
      if (residentUserId) await linkAccount(tx, id, residentUserId);
    });
    return res.json({ updated: true });
  }),
);

router.get(
  "/associations/:id/households/:householdId/residents",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const unit = await prisma.sohHousehold.findFirst({
      where: { id: String(req.params.householdId), associationId: association.id },
      select: {
        resident: { select: residentIdentity },
        members: {
          select: { user: { select: residentIdentity } },
          orderBy: [{ linkedAt: "asc" }, { userId: "asc" }],
        },
      },
    });
    if (!unit) throw new SohError(404, "Тоот олдсонгүй.");
    const accounts = unit.members.map(({ user }) => ({ ...maskedResident(user), primary: false }));
    if (unit.resident) accounts.unshift({ ...maskedResident(unit.resident), primary: true });
    return res.json({ accounts });
  }),
);

router.post(
  "/associations/:id/households/:householdId/resident",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const body = object(req.body);
    const id = String(req.params.householdId);
    const resident = await findSohResident(text(body, "identifier", 254));
    if (body.expectedUserId !== undefined && body.expectedUserId !== resident.id)
      throw new SohError(409, "Хэрэглэгчийн бүртгэл өөрчлөгдсөн байна. Дахин хайна уу.");

    await prisma.$transaction(async (tx) => {
      const [unit] = await lockUnits(tx, association.id, [id]);
      if (!unit) throw new SohError(404, "Тоот олдсонгүй.");
      await linkAccount(tx, id, resident.id, resident.profile?.fullName);
    });
    return res.json({ assigned: true });
  }),
);

router.delete(
  "/associations/:id/households/:householdId/resident",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const userId = text(object(req.body), "expectedUserId", 100);
    const id = String(req.params.householdId);
    await prisma.$transaction(async (tx) => {
      const [locked] = await lockUnits(tx, association.id, [id]);
      if (!locked) throw new SohError(404, "Тоот олдсонгүй.");
      const unit = await tx.sohHousehold.findUniqueOrThrow({
        where: { id },
        select: { residentUserId: true },
      });
      const isPrimary = unit.residentUserId === userId;
      const active = await tx.sohCharge.count({
        where: { householdId: id, paymentLinks: { some: {
          releasedAt: null,
          payment: {
            status: { in: ["CREATING", "PENDING", "REVIEW", "CANCELLING"] },
            ...(isPrimary ? {} : { initiatedById: userId }),
          },
        } } },
      });
      if (active) throw new SohError(409, "Minu QR идэвхтэй байна. Төлбөрийн төлөвөө шалгана уу.");

      if (!isPrimary) {
        const removed = await tx.sohHouseholdMember.deleteMany({ where: { householdId: id, userId } });
        if (!removed.count) throw new SohError(409, "Холбогдсон хэрэглэгч өөрчлөгдсөн байна.");
        return;
      }
      const next = await tx.sohHouseholdMember.findFirst({
        where: { householdId: id, user: { isActive: true, deletedAt: null } },
        select: { userId: true, linkedAt: true, user: { select: { profile: { select: { fullName: true } } } } },
        orderBy: [{ linkedAt: "asc" }, { userId: "asc" }],
      });
      if (next) {
        await tx.sohHouseholdMember.delete({ where: { householdId_userId: { householdId: id, userId: next.userId } } });
      }
      await tx.sohHousehold.update({
        where: { id },
        data: {
          residentUserId: next?.userId ?? null,
          // Keep a timestamp after unlinking to prevent self-linking with the old contact number.
          residentLinkedAt: next?.linkedAt ?? new Date(),
          residentName: next?.user.profile?.fullName || "",
          inviteHash: null,
          inviteExpiresAt: null,
        },
      });
    });
    return res.json({ unlinked: true });
  }),
);

router.post(
  "/associations/:id/households/:householdId/invite",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const invite = newInvite();
    const updated = await prisma.sohHousehold.updateMany({
      where: {
        id: String(req.params.householdId),
        associationId: association.id,
        residentUserId: null,
        archivedAt: null,
      },
      data: { inviteHash: invite.hash, inviteExpiresAt: invite.expiresAt },
    });
    if (!updated.count)
      throw new SohError(
        409,
        "Айл олдсонгүй эсвэл оршин суугч аль хэдийн холбогдсон байна.",
      );
    return res.json({ inviteCode: invite.code, expiresAt: invite.expiresAt });
  }),
);

export default router;
