import { Router, type Router as ExpressRouter, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { prisma } from "@mgl/database";
import type { PosCreditVoucherDetails } from "@mgl/types";
import { findRegisteredCreditBorrower } from "../../../services/credit-borrower-identity";
import {
  canAccessPosOrganization,
  requirePosUser,
  type ApiError,
} from "./_shared";
import { readCreditVoucher } from "./credit-voucher";

const router: ExpressRouter = Router();
router.use(
  "/pos/credit-vouchers",
  (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  },
  rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  }),
);

function sendError(res: Response, error: unknown) {
  const failure = error as Partial<ApiError>;
  if (failure?.status && failure.message) {
    return res.status(failure.status).json({ message: failure.message });
  }
  return res
    .status(503)
    .json({ message: "Эрхийн бичгийг шалгаж чадсангүй. Дахин оролдоно уу." });
}

router.post("/pos/credit-vouchers/status", async (req, res) => {
  try {
    const { balance } = await readCreditVoucher(prisma, req.body?.code);
    return res.json(balance);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/pos/credit-vouchers/lookup", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;
    const { voucher, balance } = await readCreditVoucher(
      prisma,
      req.body?.code,
    );
    const register =
      typeof req.body?.registerId === "string" &&
      (await prisma.posRegister.findFirst({
        where: {
          id: req.body.registerId,
          organizationId: voucher.organizationId,
          mode: "RETAIL",
          isActive: true,
          activationStatus: "APPROVED",
          deletedAt: null,
          branch: { deletedAt: null },
        },
        select: { id: true },
      }));
    if (!register || !canAccessPosOrganization(actor, voucher.organizationId)) {
      return res
        .status(403)
        .json({
          message: "Эрхийн бичгийг зөвхөн тухайн дэлгүүрийн кассанд ашиглана.",
        });
    }
    const profile = await prisma.profile.findUnique({
      where: { userId: voucher.borrowerUserId },
      select: { phoneNumber: true },
    });
    const borrower =
      profile?.phoneNumber &&
      (await findRegisteredCreditBorrower(prisma, profile.phoneNumber));
    if (!borrower || borrower.id !== voucher.borrowerUserId) {
      return res
        .status(409)
        .json({ message: "Эрхийн бичгийн зээлдэгчийн бүртгэлийг шалгана уу." });
    }
    const { id, fullName, phoneNumber } = borrower;
    const details: PosCreditVoucherDetails = {
      ...balance,
      borrower: { id, fullName, phoneNumber },
    };
    return res.json(details);
  } catch (error) {
    return sendError(res, error);
  }
});

export default router;
