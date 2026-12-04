import { Router, type Router as ExpressRouter } from "express";
import { randomUUID } from "node:crypto";
import { prisma } from "@mgl/database";
import { SohError, object, text, validAssociationPhone } from "../../services/soh/policy";
import { authOf, limits, handler, memberScope } from "./shared";

const router: ExpressRouter = Router();

router.get(
  "/associations",
  handler(async (req, res) => {
    const associations = await prisma.sohAssociation.findMany({
      where: memberScope(authOf(req).userId),
      select: {
        id: true,
        address: true,
        merchantCode: true,
        autoBilling: true,
        defaultMonthlyFee: true,
        billingDay: true,
        dueDay: true,
        reminderDay: true,
        organization: {
          select: { id: true, name: true, taxId: true, phone: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return res.json({ associations });
  }),
);

router.post(
  "/associations",
  limits(),
  handler(async (req, res) => {
    const body = object(req.body);
    const name = text(body, "name");
    const taxId = text(body, "taxId", 20).toUpperCase();
    const phone = text(body, "phone", 20);
    if (!/^[A-Z0-9А-ЯӨҮ-]{6,20}$/.test(taxId))
      throw new SohError(400, "Байгууллагын регистрээ шалгана уу.");
    if (!validAssociationPhone(phone))
      throw new SohError(400, "СӨХ-ийн 8 оронтой утасны дугаарыг зөв оруулна уу.");
    const address = text(body, "address", 500);
    const organization = await prisma.organization.create({
      data: {
        name,
        taxId,
        phone,
        address,
        slug: `soh-${randomUUID()}`,
        type: "BUSINESS_CUSTOMER",
        status: "ACTIVE",
        businessCategory: "СӨХ",
        businessPosEnabled: false,
        businessSalesEnabled: false,
        businessOrdersEnabled: false,
        businessInventoryEnabled: false,
        businessAttendanceEnabled: false,
        businessTasksEnabled: false,
        businessDeliveryEnabled: false,
        members: { create: { userId: authOf(req).userId, role: "OWNER" } },
        sohAssociation: { create: { address } },
      },
      select: { sohAssociation: { select: { id: true } } },
    });
    return res.status(201).json({ id: organization.sohAssociation!.id });
  }),
);

export default router;
