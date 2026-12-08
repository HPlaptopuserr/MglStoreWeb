import { Router, type Router as ExpressRouter } from "express";
import { createHash } from "node:crypto";
import QRCode from "qrcode";
import {
  createSystemQrInvoice,
  checkSystemQrPayment,
} from "../../services/systemqr";
import { prisma } from "@mgl/database";
import { directoryPhone, validDirectoryCredential } from "./directory-policy";

const router: ExpressRouter = Router();
router.post("/billing/callback", (_req, res) =>
  res.status(200).json({ received: true }),
);
router.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (
    req.headers.origin ||
    !validDirectoryCredential(
      req.headers.authorization,
      process.env.OFFICEMAIL_DIRECTORY_TOKEN,
    )
  ) {
    return res
      .status(401)
      .json({ code: "UNAUTHORIZED", message: "Unauthorized" });
  }
  next();
});

// Exact-phone lookup for the Office Mail backend only.
router.get("/users/lookup", async (req, res) => {
  const phone = directoryPhone(req.query.phone);
  if (!phone || Object.keys(req.query).some((key) => key !== "phone"))
    return res.status(400).json({ code: "INVALID_PHONE" });
  try {
    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        profile: {
          phoneNumber: { in: [phone, "976" + phone, "+976" + phone] },
        },
      },
      select: {
        id: true,
        profile: { select: { fullName: true, phoneNumber: true } },
      },
      take: 2,
    });
    if (users.length > 1)
      return res.status(409).json({ code: "IDENTITY_CONFLICT" });
    const user = users[0];
    if (!user || directoryPhone(user.profile?.phoneNumber) !== phone)
      return res.status(404).json({ code: "USER_NOT_FOUND" });
    return res.json({
      user: {
        id: user.id,
        phone,
        name: user.profile?.fullName?.trim() || phone,
      },
    });
  } catch (error: unknown) {
    console.error(
      "Office Mail directory lookup failed",
      error instanceof Error ? error.name : "unknown",
    );
    return res.status(503).json({ code: "DIRECTORY_UNAVAILABLE" });
  }
});

function paymentConfig() {
  // Reuse MGL's platform subscription merchant, never an organization's POS account.
  const merchantCode = (
    process.env.OFFICEMAIL_MINU_MERCHANT_CODE ||
    process.env.STORE_OWNERS_MINU_MERCHANT_CODE
  )?.trim();
  const username = (
    process.env.OFFICEMAIL_MINU_USERNAME ||
    process.env.STORE_OWNERS_MINU_USERNAME ||
    process.env.SYSTEMQR_USERNAME
  )?.trim();
  const password = (
    process.env.OFFICEMAIL_MINU_PASSWORD ||
    process.env.STORE_OWNERS_MINU_PASSWORD ||
    process.env.SYSTEMQR_PASSWORD
  )?.trim();
  if (!merchantCode || !username || !password) return null;
  return {
    merchantCode,
    username,
    password,
    merchantKey: createHash("sha256")
      .update(`${merchantCode}:${username}`)
      .digest("hex"),
  };
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
router.post("/billing/invoices", async (req, res) => {
  const body: unknown = req.body;
  if (
    !object(body) ||
    Object.keys(body).length !== 1 ||
    !text(body.id, 36) ||
    !uuid.test(body.id)
  )
    return res.status(400).json({ code: "INVALID_INPUT" });
  const config = paymentConfig();
  if (!config) return res.status(503).json({ code: "PAYMENT_NOT_CONFIGURED" });
  try {
    const result: unknown = await createSystemQrInvoice(
      {
        merchantCode: config.merchantCode,
        amount: 5000,
        referenceNumber: `office-${body.id}`,
        webhook:
          "https://mgl-api.onrender.com/internal/officemail/billing/callback",
      },
      config.username,
      config.password,
    );
    if (
      !object(result) ||
      !text(result.invoiceId, 256) ||
      !text(result.qrText, 16000) ||
      !Array.isArray(result.urls)
    )
      throw new Error("Invalid invoice response");
    const invoice = {
      invoiceId: result.invoiceId,
      qrText: result.qrText,
      urls: result.urls.slice(0, 100).flatMap((item: unknown) =>
        object(item) && text(item.link, 8192)
          ? [
              {
                name: typeof item.name === "string" ? item.name : "Банк",
                link: item.link,
              },
            ]
          : [],
      ),
    };
    const qrImage = await QRCode.toDataURL(invoice.qrText, {
      width: 320,
      margin: 2,
    });
    return res.json({
      providerId: invoice.invoiceId,
      merchantKey: config.merchantKey,
      qrImage,
      urls: invoice.urls,
    });
  } catch (error: unknown) {
    console.error(
      "Office invoice creation failed",
      error instanceof Error ? error.name : "unknown",
    );
    return res.status(503).json({ code: "PAYMENT_UNAVAILABLE" });
  }
});
router.post("/billing/check", async (req, res) => {
  const body: unknown = req.body;
  if (
    !object(body) ||
    Object.keys(body).length !== 2 ||
    !text(body.providerId, 256) ||
    !text(body.merchantKey, 64) ||
    !/^[a-f0-9]{64}$/.test(body.merchantKey)
  )
    return res.status(400).json({ code: "INVALID_INPUT" });
  const config = paymentConfig();
  if (!config || config.merchantKey !== body.merchantKey)
    return res.status(503).json({ code: "PAYMENT_NOT_CONFIGURED" });
  try {
    const result = await checkSystemQrPayment(
      {
        merchantCode: config.merchantCode,
        invoiceNumber: body.providerId,
        expectedAmount: 5000,
      },
      config.username,
      config.password,
    );
    return res.json({ paid: result.paid });
  } catch (error: unknown) {
    console.error(
      "Office payment verification failed",
      error instanceof Error ? error.name : "unknown",
    );
    return res.status(503).json({ code: "PAYMENT_UNAVAILABLE" });
  }
});
export default router;
