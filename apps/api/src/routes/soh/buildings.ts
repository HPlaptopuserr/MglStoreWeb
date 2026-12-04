import { Router, type Router as ExpressRouter } from "express";
import { prisma, Prisma } from "@mgl/database";
import { SohError, object, planBuilding, parseBuildingDetails, billingEnabled, monthlyTariff } from "../../services/soh/policy";
import { maskedResident, residentIdentity } from "../../services/soh/residents";
import { limits, handler, associationFor } from "./shared";

const router: ExpressRouter = Router();

router.get(
  "/associations/:id/buildings",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const now = new Date();
    const buildings = await prisma.sohBuilding.findMany({
      where: { associationId: association.id },
      select: {
        id: true, name: true, address: true, floors: true,
        entranceCount: true, unitCount: true,
        households: {
          where: { archivedAt: null },
          select: {
            residentUserId: true, inviteExpiresAt: true,
            charges: {
              where: { paidAt: null, voidedAt: null },
              select: { dueAt: true },
              orderBy: { dueAt: "asc" },
              take: 1,
            },
          },
        },
      },
      orderBy: { name: "asc" },
    });
    return res.json({
      buildings: buildings.map(({ households, ...building }) => ({
        ...building,
        stats: {
          units: households.length,
          connected: households.filter((unit) => unit.residentUserId).length,
          invited: households.filter((unit) => !unit.residentUserId && unit.inviteExpiresAt && unit.inviteExpiresAt > now).length,
          unpaid: households.filter((unit) => unit.charges.length > 0).length,
          overdue: households.filter((unit) => unit.charges[0]?.dueAt < now).length,
        },
      })),
    });
  }),
);

router.post(
  "/associations/:id/buildings/preview",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const { building, units } = planBuilding(req.body);
    const existing = await prisma.sohBuilding.findUnique({
      where: { associationId_name: { associationId: association.id, name: building.name } },
      select: { id: true },
    });
    return res.json({
      units,
      total: units.length,
      conflicts: existing ? ["Ийм нэртэй байр бүртгэлтэй байна."] : [],
    });
  }),
);

router.post(
  "/associations/:id/buildings",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const { building, units } = planBuilding(req.body);
    const body = object(req.body);
    const monthlyFee = monthlyTariff(association.defaultMonthlyFee?.toString() ?? body.monthlyFee);
    const isActive = billingEnabled(body.isActive ?? body.activateAll, monthlyFee);
    const created = await prisma.$transaction(async (tx) => {
      const record = await tx.sohBuilding.create({
        data: { ...building, associationId: association.id },
        select: { id: true },
      });
      await tx.sohHousehold.createMany({
        data: units.map((unit) => ({
          ...unit,
          associationId: association.id,
          building: building.name,
          residentName: "",
          monthlyFee,
          isActive,
        })),
      });
      return record;
    });
    return res.status(201).json(created);
  }),
);

router.patch(
  "/associations/:id/buildings/:buildingId",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const where = { id: String(req.params.buildingId), associationId: association.id };
    const details = parseBuildingDetails(req.body);
    await prisma.$transaction(async (tx) => {
      const building = await tx.sohBuilding.findFirst({
        where, select: { name: true, address: true },
      });
      if (!building) throw new SohError(404, "Байр олдсонгүй.");
      if (building.name !== details.name || building.address !== details.address) {
        await tx.$queryRaw`
          SELECT id FROM "SohHousehold"
          WHERE "associationId" = ${association.id} AND building = ${building.name}
          ORDER BY id FOR UPDATE
        `;
        const pending = await tx.sohAgreement.findFirst({
          where: { buildingId: where.id, acceptedAt: null, revokedAt: null },
          select: { id: true },
        });
        if (pending) throw new SohError(409, "Энэ байрны хүлээгдэж буй гэрээг цуцалсны дараа нэр, хаягийг засна уу.");
      }
      const updated = await tx.sohBuilding.updateMany({
        where: { ...where, name: building.name, address: building.address },
        data: details,
      });
      if (!updated.count) throw new SohError(409, "Байрны мэдээлэл шинэчлэгдсэн байна. Дахин нээнэ үү.");
    });
    return res.json({ updated: true });
  }),
);

router.get(
  "/associations/:id/buildings/:buildingId/units",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const building = await prisma.sohBuilding.findFirst({
      where: { id: String(req.params.buildingId), associationId: association.id },
      select: {
        households: {
          where: { archivedAt: req.query.archived === "1" ? { not: null } : null },
          select: {
            id: true, entrance: true, floor: true, unitNumber: true, residentName: true,
            resident: { select: residentIdentity }, inviteExpiresAt: true, monthlyFee: true, isActive: true,
            archivedAt: true, residentLinkedAt: true,
            charges: { where: { paidAt: null, voidedAt: null }, select: { amount: true, dueAt: true } },
          },
          orderBy: [{ entrance: "asc" }, { floor: "desc" }, { unitNumber: "asc" }],
        },
      },
    });
    if (!building) throw new SohError(404, "Байр олдсонгүй.");
    const now = new Date();
    return res.json({
      units: building.households.map(({ id, resident, inviteExpiresAt, charges, ...unit }) => {
        let unpaid = new Prisma.Decimal(0);
        let overdue = new Prisma.Decimal(0);
        for (const charge of charges) {
          unpaid = unpaid.plus(charge.amount);
          if (charge.dueAt < now) overdue = overdue.plus(charge.amount);
        }
        return {
          ...unit,
          monthlyFee: association.defaultMonthlyFee ?? unit.monthlyFee,
          householdId: id,
          resident: resident ? maskedResident(resident) : null,
          invite: inviteExpiresAt && inviteExpiresAt > now ? { expiresAt: inviteExpiresAt } : null,
          balance: { unpaid: unpaid.toFixed(2), overdue: overdue.toFixed(2) },
        };
      }),
    });
  }),
);

export default router;
