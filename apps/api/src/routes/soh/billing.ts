import { Router, type Router as ExpressRouter } from "express";
import { prisma, Prisma } from "@mgl/database";
import { SohError, object, text, billingPeriod, dueDate, money } from "../../services/soh/policy";
import { parseServiceTemplates } from "../../services/soh/service-templates";
import { outstandingBalances } from "../../services/soh/outstanding";
import { createMonthlyCharges, monthlyPreview } from "../../services/soh/unit-billing";
import { createHistoricalCharges, createOneOffCharges, parseManualPayment, recordAdminChargeAction } from "../../services/soh/charge-admin";
import { ulaanbaatarMonth } from "../../services/soh/reminders";
import { authOf, limits, handler, associationFor } from "./shared";

const router: ExpressRouter = Router();

router.get(
  "/associations/:id/billing/preview",
  handler(async (req, res) => {
    const association = await associationFor(req);
    return res.json(await monthlyPreview(
      association.id, billingPeriod(req.query.period), association.defaultMonthlyFee,
    ));
  }),
);

router.post(
  "/associations/:id/billing",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const body = object(req.body);
    const period = billingPeriod(body.period);
    const dueAt = dueDate(body.dueDate, period);
    const reminderDate = text(body, "reminderDate", 10);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(reminderDate) ||
      reminderDate.slice(0, 7) !== period ||
      reminderDate > String(body.dueDate)
    )
      throw new SohError(
        400,
        "Сануулах огноо тухайн сард, төлөх өдрөөс хэтрэхгүй байна.",
      );
    dueDate(reminderDate, period);
    const remindAt = new Date(`${reminderDate}T01:00:00.000Z`); // 09:00 Ulaanbaatar.
    const created = await createMonthlyCharges(association.id, period, { dueAt, remindAt });
    return res.json({
      created,
      message: `${created} нэхэмжлэл үүслээ. Өмнөх нэхэмжлэл давхардаагүй.`,
    });
  }),
);

router.post(
  "/associations/:id/billing/historical",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const result = await createHistoricalCharges(association.id, req.body, ulaanbaatarMonth(new Date()).period);
    return res.status(result.created ? 201 : 200).json(result);
  }),
);

router.post(
  "/associations/:id/charges",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const result = await createOneOffCharges(association.id, req.body, req.get("Idempotency-Key"));
    return res.status(result.created ? 201 : 200).json(result);
  }),
);

router.post(
  "/associations/:id/charges/:chargeId/void",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const reason = text(object(req.body), "reason", 500);
    return res.json(await recordAdminChargeAction(association.id, String(req.params.chargeId), authOf(req).userId, {
      action: "void", reason,
    }));
  }),
);

router.post(
  "/associations/:id/charges/:chargeId/manual-payment",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    return res.json(await recordAdminChargeAction(
      association.id, String(req.params.chargeId), authOf(req).userId, parseManualPayment(req.body),
    ));
  }),
);

router.get(
  "/associations/:id/charges",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const period = billingPeriod(req.query.period);
    const charges = await prisma.sohCharge.findMany({
      where: { period, household: { associationId: association.id } },
      select: {
        id: true,
        period: true,
        amount: true,
        serviceItems: true,
        dueAt: true,
        paidAt: true,
        reminderStatus: true,
        reminderSentAt: true,
        kind: true,
        title: true,
        voidedAt: true,
        voidReason: true,
        voidedById: true,
        manualPaymentMethod: true,
        manualPaymentNote: true,
        manualPaidById: true,
        manualRecordedAt: true,
        household: {
          select: {
            id: true,
            building: true,
            entrance: true,
            unitNumber: true,
            residentName: true,
          },
        },
        paymentLinks: {
          where: { releasedAt: null },
          select: { payment: { select: { id: true, status: true } } },
          take: 1,
        },
      },
      orderBy: [
        { household: { building: "asc" } },
        { household: { unitNumber: "asc" } },
      ],
    });
    const current = charges.filter((charge) => charge.kind === "monthly" && !charge.voidedAt);
    return res.json({
      charges: charges.map(({ paymentLinks, ...charge }) => ({
        ...charge,
        payment: paymentLinks[0]?.payment ?? null,
      })),
      summary: {
        total: current.length,
        paid: current.filter((charge) => charge.paidAt).length,
        invoiced: Prisma.Decimal.sum(
          0,
          ...current.map((charge) => charge.amount),
        ).toFixed(2),
        collected: Prisma.Decimal.sum(
          0,
          ...current
            .filter((charge) => charge.paidAt)
            .map((charge) => charge.amount),
        ).toFixed(2),
      },
    });
  }),
);

router.get(
  "/associations/:id/outstanding",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const period = billingPeriod(req.query.period);
    return res.json(await outstandingBalances(association.id, period));
  }),
);

router.get(
  "/associations/:id/outstanding/:householdId",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const household = await prisma.sohHousehold.findFirst({
      where: { id: String(req.params.householdId), associationId: association.id },
      select: {
        charges: {
          where: { paidAt: null, voidedAt: null },
          select: { id: true, period: true, kind: true, title: true, amount: true, dueAt: true, paidAt: true },
          orderBy: { period: "desc" },
        },
      },
    });
    if (!household) throw new SohError(404, "Айл өрх олдсонгүй.");
    return res.json({ charges: household.charges });
  }),
);

router.get(
  "/associations/:id/service-templates",
  handler(async (req, res) => {
    const association = await associationFor(req);
    return res.json({ templates: association.serviceTemplates });
  }),
);

router.put(
  "/associations/:id/service-templates",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const templates = parseServiceTemplates(object(req.body).templates);
    await prisma.sohAssociation.update({
      where: { id: association.id },
      data: { serviceTemplates: templates },
    });
    return res.json({ templates });
  }),
);

router.put(
  "/associations/:id/monthly-fee",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const saved = await prisma.sohAssociation.update({
      where: { id: association.id },
      data: { defaultMonthlyFee: money(object(req.body).monthlyFee) },
      select: { defaultMonthlyFee: true },
    });
    return res.json(saved);
  }),
);

router.put(
  "/associations/:id/schedule",
  handler(async (req, res) => {
    const association = await associationFor(req);
    const body = object(req.body);
    const { billingDay, reminderDay, dueDay, autoBilling } = body;
    if (
      typeof autoBilling !== "boolean" ||
      ![billingDay, reminderDay, dueDay].every(
        (value) =>
          typeof value === "number" &&
          Number.isInteger(value) &&
          value >= 1 &&
          value <= 28,
      ) ||
      Number(billingDay) > Number(reminderDay) ||
      Number(reminderDay) > Number(dueDay)
    )
      throw new SohError(
        400,
        "Нэхэмжлэх, сануулах, төлөх өдрүүд 1–28 хооронд, энэ дарааллаар байна.",
      );
    await prisma.sohAssociation.update({
      where: { id: association.id },
      data: {
        autoBilling,
        billingDay: Number(billingDay),
        reminderDay: Number(reminderDay),
        dueDay: Number(dueDay),
      },
    });
    return res.json({ saved: true });
  }),
);

export default router;
