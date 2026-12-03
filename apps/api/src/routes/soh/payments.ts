import { Router, type Router as ExpressRouter } from "express";
import { prisma } from "@mgl/database";
import { isLocalMinuMerchant, validateLocalMinu } from "../../services/soh/local-minu";
import { validateSystemQrCredentials } from "../../services/systemqr";
import { SohError, object, text, encryptCredentials } from "../../services/soh/policy";
import { readEmailProfile } from "../../services/soh/email";
import { createPayment, createBalancePayment, checkPayment } from "../../services/soh/payment";
import { authOf, privateAssociation, limits, handler, associationFor } from "./shared";

const router: ExpressRouter = Router();

router.put(
  "/associations/:id/minu",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const body = object(req.body);
    const merchantCode = text(body, "merchantCode", 200);
    const username = text(body, "username", 200);
    const password = text(body, "password", 1024);
    // Only the sub-merchant's own credentials may be configured here.
    if (merchantCode !== username)
      throw new SohError(
        400,
        "СӨХ-ийн өөрийн subMerchant code болон түүнд олгосон нэвтрэх эрхийг ашиглана уу.",
      );
    const encrypted = encryptCredentials(username, password);
    if (isLocalMinuMerchant(merchantCode)) {
      validateLocalMinu(association.id, password);
    } else {
      try {
        await validateSystemQrCredentials(username, password);
      } catch {
        throw new SohError(
          502,
          "Minu нэвтрэх эрх баталгаажаагүй байна. Merchant code, нууц үг болон холболтоо шалгана уу.",
        );
      }
    }
    await prisma.sohAssociation.update({
      where: { id: association.id },
      data: { merchantCode, merchantCredentials: encrypted },
    });
    return res.json({ connected: true, merchantCode });
  }),
);

router.post(
  "/charges/:chargeId/pay",
  limits(),
  handler(async (req, res) => {
    const profile = await readEmailProfile(authOf(req).userId);
    if (!profile.verified)
      throw new SohError(403, "Имэйл хаягаа баталгаажуулна уу.");
    return res.json(
      await createPayment(String(req.params.chargeId), authOf(req).userId),
    );
  }),
);

router.post(
  "/households/:householdId/pay-balance",
  limits(),
  handler(async (req, res) => {
    const userId = authOf(req).userId;
    const profile = await readEmailProfile(userId);
    if (!profile.verified)
      throw new SohError(403, "Имэйл хаягаа баталгаажуулна уу.");
    const { chargeIds } = object(req.body);
    if (
      !Array.isArray(chargeIds) ||
      !chargeIds.length ||
      chargeIds.length > 1212 ||
      !chargeIds.every((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64)
    )
      throw new SohError(400, "Төлөх нэхэмжлэлийн жагсаалтыг шалгана уу.");

    return res.json(await createBalancePayment(String(req.params.householdId), userId, chargeIds));
  }),
);

router.post(
  "/payments/:paymentId/check",
  limits(),
  handler(async (req, res) => {
    const payment = await prisma.sohPayment.findFirst({
      where: {
        id: String(req.params.paymentId),
        OR: [{ paidAt: null }, { initiatedById: authOf(req).userId }],
        charge: {
          household: {
            residentUserId: authOf(req).userId,
            association: privateAssociation,
          },
        },
      },
      select: { id: true },
    });
    if (!payment) throw new SohError(404, "Төлбөр олдсонгүй.");
    return res.json(await checkPayment(payment.id));
  }),
);

router.post(
  "/associations/:id/payments/:paymentId/check",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const payment = await prisma.sohPayment.findFirst({
      where: {
        id: String(req.params.paymentId),
        charge: { household: { associationId: association.id } },
      },
      select: { id: true },
    });
    if (!payment) throw new SohError(404, "Төлбөр олдсонгүй.");
    return res.json(await checkPayment(payment.id));
  }),
);

export default router;
