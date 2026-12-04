import { Router, type Router as ExpressRouter } from "express";
import { prisma } from "@mgl/database";
import { isLocalMinuMerchant, validateLocalMinu } from "../../services/soh/local-minu";
import {
  registerSystemQrSubMerchant,
  SystemQrLocationValidationError,
  validateSystemQrCredentials,
} from "../../services/systemqr";
import { parseMinuRegistration } from "../../services/minu-registration";
import {
  isSystemQrRegistration001,
  isSystemQrRegistrationDuplicate,
  SYSTEMQR_REGISTRATION_001_MESSAGE,
} from "../../services/systemqr-registration-error";
import { SohError, object, text, encryptCredentials } from "../../services/soh/policy";
import { createPayment, createBalancePayment, checkPayment } from "../../services/soh/payment";
import { residentAccess } from "../../services/soh/residents";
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
  "/associations/:id/minu/register",
  limits(),
  handler(async (req, res) => {
    const association = await associationFor(req);
    const registration = parseMinuRegistration({
      ...object(req.body),
      corporateFlag: "1",
      corporateName: association.organization.name,
      registerNumber: association.organization.taxId,
    }, "company");
    if (!registration)
      throw new SohError(400, "Minu бүртгэлийн мэдээлэл буруу байна. Данс, эзэмшигч, байршлаа шалгана уу.");

    const result = await prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<{ merchantCode: string | null }[]>`
        SELECT "merchantCode" FROM "SohAssociation" WHERE id = ${association.id} FOR UPDATE
      `;
      if (!current || current.merchantCode)
        throw new SohError(409, "СӨХ-д Minu мерчант холбогдсон байна.");

      const registered = await registerSystemQrSubMerchant(registration).catch((error: unknown) => {
        if (error instanceof SystemQrLocationValidationError)
          return { success: false as const, code: "INVALID_LOCATION", message: error.message };
        if (isSystemQrRegistrationDuplicate(error))
          return { success: false as const, alreadyRegistered: true, message: "Энэ СӨХ Minu-д бүртгэлтэй байна. Бүртгэлтэй мерчантаа код, нууц үгээр холбоно уу." };
        if (isSystemQrRegistration001(error))
          throw new SohError(502, SYSTEMQR_REGISTRATION_001_MESSAGE);
        throw new SohError(502, "Minu бүртгэлийг баталгаажуулж чадсангүй. Дахин оролдоно уу.");
      });
      if ("success" in registered) return registered;

      const merchantCode = registered.merchantCode.trim();
      const username = registered.username.trim();
      const { password } = registered;
      const master = process.env.SYSTEMQR_USERNAME?.trim();
      if (!merchantCode || !username || merchantCode === master || username === master || isLocalMinuMerchant(merchantCode))
        throw new SohError(502, "Minu-гээс СӨХ-ийн мерчантын мэдээлэл зөв ирсэнгүй.");

      if (!password) return {
        success: false as const,
        code: "CREDENTIALS_REQUIRED",
        merchantCode,
        message: "Minu мерчант үүссэн байна. Холболтоо дуусгахын тулд Minu-ийн нууц үгээ оруулна уу.",
      };

      const merchantCredentials = encryptCredentials(username, password);
      await tx.sohAssociation.update({
        where: { id: association.id },
        data: { merchantCode, merchantCredentials },
      });
      return { success: true as const, merchantCode };
    }, { timeout: 45000 });
    const status = result.success ? 201 : result.code === "INVALID_LOCATION" ? 400 : 409;
    return res.status(status).json(result);
  }),
);

router.post(
  "/charges/:chargeId/pay",
  limits(),
  handler(async (req, res) => {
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
            ...residentAccess(authOf(req).userId),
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
