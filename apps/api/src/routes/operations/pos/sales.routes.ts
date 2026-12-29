import { mglClubPosUnitDiscount, MGL_CLUB_POS_TIERS, type MglClubPosMembership } from "@mgl/types";
import { recordClubPosDiscount } from "../../../services/mgl-club-pos-discounts";
import { isClubPosStoreEnabled, resolveClubPosMembership } from "../../../services/mgl-club-pos";
import { resolveCreditBorrowerIdentity } from "../../../services/credit-borrower-identity";
import { mapCreditSaleResponse } from "./credit-response";
import { applyCreditVoucher } from "./credit-voucher";
import { readPosFiscalTaxTotals } from "@mgl/types";
import { fiscalAmountError, fiscalIdentityConflict } from "./fiscal-amount-validation";
import { generatePosReceiptNumber } from "./pos-receipt-number";
import { calculatePosInclusiveVat, calculatePosLineAmounts } from "@mgl/types";
import { capturePosRecipeSnapshots } from "../../../services/pos-recipe-snapshot.service";
import { calculateRestaurantSelectedUnitDiscount } from "@mgl/types";
import {
  calculateCafeRegularCustomerUnitDiscount,
  normalizeCafeRegularCustomerPhone,
  normalizeCashPayment,
} from "@mgl/types";
import { parseCreditWorkDetails } from "./credit-work-details";
import { checkoutFromPayload, isQrCancellationConfirmed, sameCheckout, type CardCheckout } from "../../../services/pos-card-checkout";
import { lockOrganizationInventory } from "../../../services/vendor-inventory-warehouse.service";
import { assertProductInventoryOwnership } from "../../../services/warehouse-product-ownership";
import { getPosDiscountProfileType } from "./discount-profile";
import { loadRetailEmployeeQuote, priceEmployeeSale } from "../../../services/pos-employee-pricing";
import { RETAIL_EMPLOYEE_SALE_PREFIX, hasEmployeePricing } from "@mgl/types";
import crypto from "crypto";
import { Router, type Router as ExpressRouter } from "express";
import {
  prisma,
  AuditAction,
  InventoryReason,
  KitchenTicketStatus,
  MPointLedgerType,
  PaymentMethod,
  PosPaymentStatus,
  PosQPayStatus,
  PosActivationStatus,
  RestaurantOrderMode,
  ShiftStatus,
} from "@mgl/database";
import type { Prisma } from "@mgl/database";
import {
  adjustStock,
  resolveOrgWarehouse,
} from "../../../services/inventory.service";
import { hasOrgMembership } from "../../../services/permission.service";
import { checkQPayPayment, createQPayInvoice } from "../../../services/qpay";
import { buildQPayMerchantContextFromPosRegister } from "../../../services/qpay.merchant-context";
import { getVendorMerchantConfig } from "../../../services/vendor-merchant.service";
import {
  requirePosUser,
  requireAdminUser,
  normalizePaymentMethod,
  normalizeRegisterName,
  roundMoney,
  moneyMatches,
  signPayload,
  timingSafeEqualHex,
  getHeaderValue,
  parseBridgeResultStatus,
  parseQPaySuccess,
  parseOptionalDate,
  makePushEcrReferral,
  pushEcrHeaders,
  pushEcrBaseUrl,
  allowPosSimulation,
  isProdLikeEnv,
  bridgeSharedSecret,
  pushEcrDefaultTerminalId,
  MONEY_EPSILON,
  SELF_SERVICE_SHIFT_NOTE,
  type AuthUser,
  type ApiError,
  type SaleLineInput,
  type SalePaymentLineInput,
  type CreateSaleBody,
  type PushEcrPurchaseResponse,
  toApiError,
  parseAuthClaims,
  runtimeEnv,
} from "./_shared";
import {
  calculatePosCreditPayable,
  resolvePosCreditDueDate,
} from "./credit-interest";
import { resolvePosSaleLineCost } from "./pos-sale-cost";
import { resolvePaidRestaurantTicketStatus } from "./restaurant-ticket-lifecycle";
import {
  canUsePosRegisterForMode,
  getRequiredSaleRegisterMode,
} from "./pos-register-mode";
import { calculateTakeawayPackagingFee } from "./takeaway-packaging";
import {
  EBARIMT_RESTAURANT_SELF_SERVICE_CLASSIFICATION_CODE,
  SELF_SERVICE_TAKEAWAY_PACKAGING_SKU,
  formatPosQuantity,
  fromPosStoredStockQuantity,
  normalizePosMeasureUnit,
  roundPosQuantity,
  toPosStoredStockQuantity,
} from "@mgl/types";

const router: ExpressRouter = Router();

type PosLoyaltyRedemptionStatus =
  | "PENDING"
  | "CONFIRMED"
  | "CONSUMED"
  | "EXPIRED"
  | "CANCELLED";

const POS_LOYALTY_REDEMPTION_STATUS = {
  PENDING: "PENDING",
  CONFIRMED: "CONFIRMED",
  CONSUMED: "CONSUMED",
  EXPIRED: "EXPIRED",
  CANCELLED: "CANCELLED",
} as const;

const POS_MPOINT_BASE_RATE = Number(process.env.POS_MPOINT_BASE_RATE || 0.01);
const POS_MPOINT_MEMBER_RATE = Number(
  process.env.POS_MPOINT_MEMBER_RATE || POS_MPOINT_BASE_RATE,
);
const POS_LOYALTY_REDEEM_SESSION_TTL_MS =
  Math.max(1, Number(process.env.POS_LOYALTY_REDEEM_SESSION_TTL_MINUTES || 5)) *
  60 *
  1000;

const normalizeLoyaltyPhone = (value: unknown) =>
  String(value || "").replace(/\D/g, "");
const cleanOptionalText = (value: unknown) => {
  const text = String(value ?? "").trim();
  return text || null;
};

const createRedeemSessionToken = () =>
  crypto.randomBytes(24).toString("base64url");

const buildLoyaltyRedeemQrPayload = (token: string) =>
  `mglstore://loyalty/redeem?token=${encodeURIComponent(token)}`;

const generateKitchenTicketNumber = () => {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = `${Date.now().toString().slice(-6)}${crypto
    .randomBytes(2)
    .toString("hex")
    .toUpperCase()}`;
  return `KT-${date}-${suffix}`;
};

type PosLoyaltyRedeemSessionRecord = {
  id: string;
  token: string;
  organizationId: string;
  branchId: string;
  registerId: string | null;
  cashierId: string;
  userId: string;
  customerPhone: string;
  requestedPoints: number;
  saleTotal: unknown;
  status: PosLoyaltyRedemptionStatus;
  expiresAt: Date;
  confirmedAt: Date | null;
};

type PosLoyaltyRedeemSessionClient = Pick<
  Prisma.TransactionClient,
  "$queryRaw" | "$executeRaw"
>;

const mapLoyaltyRedeemSession = (
  session: {
    id: string;
    token: string;
    status: PosLoyaltyRedemptionStatus;
    customerPhone: string;
    requestedPoints: number;
    saleTotal: unknown;
    expiresAt: Date;
    confirmedAt: Date | null;
  },
  extras: {
    customerName?: string | null;
    balance?: number;
  } = {},
) => ({
  id: session.id,
  token: session.token,
  qrPayload: buildLoyaltyRedeemQrPayload(session.token),
  status: session.status,
  phone: session.customerPhone,
  customerName: extras.customerName ?? null,
  balance: extras.balance ?? 0,
  requestedPoints: session.requestedPoints,
  saleTotal: Number(session.saleTotal),
  expiresAt: session.expiresAt.toISOString(),
  confirmedAt: session.confirmedAt?.toISOString() ?? null,
});

const selectRedeemSessionById = async (
  tx: PosLoyaltyRedeemSessionClient,
  id: string,
) => {
  const rows = await tx.$queryRaw<PosLoyaltyRedeemSessionRecord[]>`
    SELECT
      "id",
      "token",
      "organizationId",
      "branchId",
      "registerId",
      "cashierId",
      "userId",
      "customerPhone",
      "requestedPoints",
      "saleTotal",
      "status",
      "expiresAt",
      "confirmedAt"
    FROM "PosLoyaltyRedemptionSession"
    WHERE "id" = ${id}
    LIMIT 1
  `;
  return rows[0] || null;
};

const createRedeemSession = async (input: {
  organizationId: string;
  branchId: string;
  registerId: string | null;
  cashierId: string;
  userId: string;
  customerPhone: string;
  requestedPoints: number;
  saleTotal: number;
  expiresAt: Date;
}) => {
  const rows = await prisma.$queryRaw<PosLoyaltyRedeemSessionRecord[]>`
    INSERT INTO "PosLoyaltyRedemptionSession" (
      "id",
      "token",
      "organizationId",
      "branchId",
      "registerId",
      "cashierId",
      "userId",
      "customerPhone",
      "requestedPoints",
      "saleTotal",
      "status",
      "expiresAt",
      "createdAt",
      "updatedAt"
    )
    VALUES (
      ${crypto.randomUUID()},
      ${createRedeemSessionToken()},
      ${input.organizationId},
      ${input.branchId},
      ${input.registerId},
      ${input.cashierId},
      ${input.userId},
      ${input.customerPhone},
      ${input.requestedPoints},
      ${input.saleTotal},
      CAST(${POS_LOYALTY_REDEMPTION_STATUS.PENDING} AS "PosLoyaltyRedemptionStatus"),
      ${input.expiresAt},
      ${new Date()},
      ${new Date()}
    )
    RETURNING
      "id",
      "token",
      "organizationId",
      "branchId",
      "registerId",
      "cashierId",
      "userId",
      "customerPhone",
      "requestedPoints",
      "saleTotal",
      "status",
      "expiresAt",
      "confirmedAt"
  `;
  return rows[0]!;
};

const updateRedeemSessionStatus = async (
  tx: PosLoyaltyRedeemSessionClient,
  input: {
    id: string;
    status: PosLoyaltyRedemptionStatus;
    expectedStatus?: PosLoyaltyRedemptionStatus;
    consumedAt?: Date;
    saleId?: string;
  },
) => {
  return tx.$executeRaw`
    UPDATE "PosLoyaltyRedemptionSession"
    SET
      "status" = CAST(${input.status} AS "PosLoyaltyRedemptionStatus"),
      "consumedAt" = COALESCE(${input.consumedAt ?? null}, "consumedAt"),
      "saleId" = COALESCE(${input.saleId ?? null}, "saleId"),
      "updatedAt" = ${new Date()}
    WHERE "id" = ${input.id}
      AND (
        CAST(${input.expectedStatus ?? null} AS "PosLoyaltyRedemptionStatus") IS NULL
        OR "status" = CAST(${input.expectedStatus ?? null} AS "PosLoyaltyRedemptionStatus")
      )
  `;
};


const isMembershipActive = (user: {
  isPrime: boolean;
  membershipExpiresAt?: Date | null;
}) =>
  Boolean(
    user.isPrime &&
    (!user.membershipExpiresAt ||
      user.membershipExpiresAt.getTime() > Date.now()),
  );

const getPosMPointRate = (
  user: { isPrime: boolean; membershipExpiresAt?: Date | null } | null,
) =>
  user && isMembershipActive(user)
    ? Math.max(POS_MPOINT_BASE_RATE, POS_MPOINT_MEMBER_RATE)
    : POS_MPOINT_BASE_RATE;

const resolveLoyaltyUser = async (
  tx: Prisma.TransactionClient,
  phone: string,
) => {
  const baseWhere = {
    isActive: true,
    deletedAt: null,
  };
  const select = {
    id: true,
    isPrime: true,
    membershipExpiresAt: true,
    profile: { select: { fullName: true, phoneNumber: true } },
  };

  const profileMatch = await tx.user.findFirst({
    where: {
      ...baseWhere,
      profile: { phoneNumber: phone },
    },
    select,
  });
  if (profileMatch) return profileMatch;

  return tx.user.findFirst({
    where: {
      ...baseWhere,
      membershipDiscountPhone: phone,
    },
    select,
  });
};

const getPointBalance = async (
  tx: Pick<Prisma.TransactionClient, "mPointLedger">,
  userId: string,
) => {
  const balance = await tx.mPointLedger.aggregate({
    where: { userId },
    _sum: { amount: true },
  });
  return Number(balance._sum.amount || 0);
};

type PosSaleEbarimtFields = {
  ebarimtStatus: string | null;
  ebarimtBillId: string | null;
  ebarimtReceiptId: string | null;
  ebarimtQrData: string | null;
  ebarimtLottery: string | null;
  ebarimtDate: Date | null;
  ebarimtError: string | null;
  ebarimtPayload: Prisma.JsonValue | null;
  ebarimtSyncedAt: Date | null;
};

const readEbarimtMetadata = (payload: Prisma.JsonValue | null) => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {};
  }

  const source = payload as Record<string, Prisma.JsonValue>;
  const text = (key: string) => {
    const value = source[key];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };
  const storedType = text("receiptType")?.toUpperCase();
  const response =
    source.response &&
    typeof source.response === "object" &&
    !Array.isArray(source.response)
      ? (source.response as Record<string, Prisma.JsonValue>)
      : null;
  const responseDate =
    response && typeof response.date === "string" ? response.date.trim() : null;

  return {
    receiptType:
      storedType === "B2B" || storedType === "B2C" ? storedType : null,
    customerName: text("customerName"),
    customerTin: text("customerTin"),
    customerRegNo: text("customerRegNo"),
    posApiDate: text("posApiDate") || text("date") || responseDate || null,
  };
};

export const mapEbarimtReceipt = (sale: PosSaleEbarimtFields) => {
  if (
    !sale.ebarimtStatus &&
    !sale.ebarimtBillId &&
    !sale.ebarimtReceiptId &&
    !sale.ebarimtQrData &&
    !sale.ebarimtLottery &&
    !sale.ebarimtError
  ) {
    return null;
  }

  const metadata = readEbarimtMetadata(sale.ebarimtPayload);
  return {
    status: sale.ebarimtStatus,
    ...(sale.ebarimtStatus === "SUCCESS" ? readPosFiscalTaxTotals(sale.ebarimtPayload) : {}),
    billId: sale.ebarimtBillId,
    receiptId: sale.ebarimtReceiptId,
    qrData: sale.ebarimtQrData,
    lottery: sale.ebarimtLottery,
    // DELETE /rest/receipt requires the exact local timestamp returned by
    // PosAPI. Do not round-trip it through Date/UTC when the raw value exists.
    date: metadata.posApiDate ?? sale.ebarimtDate?.toISOString() ?? null,
    error: sale.ebarimtError,
    syncedAt: sale.ebarimtSyncedAt?.toISOString() ?? null,
    receiptType: metadata.receiptType,
    customerName: metadata.customerName,
    customerTin: metadata.customerTin,
    customerRegNo: metadata.customerRegNo,
  };
};

const parseEbarimtDate = (value: unknown): Date | null => {
  if (!value) return null;
  const normalized = String(value).trim().replace(" ", "T");
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

router.get("/pos/loyalty/lookup", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const phone = normalizeLoyaltyPhone(req.query.phone);
    if (phone.length < 6) {
      return res.status(400).json({ message: "Утасны дугаар буруу байна" });
    }

    const user = await resolveLoyaltyUser(prisma, phone);
    if (!user) {
      return res.json({
        found: false,
        phone,
        balance: 0,
        earnRate: POS_MPOINT_BASE_RATE,
        membershipBadge: "NONE",
      });
    }

    return res.json({
      found: true,
      phone,
      customerName: user.profile?.fullName || null,
      balance: await getPointBalance(prisma, user.id),
      earnRate: getPosMPointRate(user),
      membershipBadge: isMembershipActive(user) ? "MEMBER" : "STANDARD",
    });
  } catch (error) {
    console.error("GET /pos/loyalty/lookup error", error);
    return res
      .status(500)
      .json({ message: "M Point мэдээлэл авахад алдаа гарлаа" });
  }
});

router.post("/pos/loyalty/redeem-sessions", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const phone = normalizeLoyaltyPhone(req.body?.phone);
    const requestedPoints = Math.max(
      0,
      Math.floor(Number(req.body?.redeemPoints || 0)),
    );
    const saleTotal = roundMoney(Number(req.body?.saleTotal || 0));
    const registerId = String(req.body?.registerId || "").trim() || null;
    const organizationId =
      String(req.body?.organizationId || "").trim() || null;
    let branchId = String(req.body?.branchId || "").trim() || null;

    if (phone.length < 6) {
      return res
        .status(400)
        .json({ message: "M Point хэрэглэгчийн утас шаардлагатай" });
    }
    if (requestedPoints <= 0) {
      return res
        .status(400)
        .json({ message: "Хасуулах M Point 0-оос их байх ёстой" });
    }
    if (!Number.isFinite(saleTotal) || saleTotal <= 0) {
      return res.status(400).json({ message: "Sale дүн буруу байна" });
    }
    if (requestedPoints > saleTotal) {
      return res
        .status(400)
        .json({ message: "Хасуулах оноо нийт дүнгээс их байж болохгүй" });
    }

    let effectiveOrganizationId =
      actor.role === "ADMIN" ? organizationId : actor.organizationId;

    if (registerId) {
      const register = await prisma.posRegister.findUnique({
        where: { id: registerId },
        select: {
          id: true,
          branchId: true,
          organizationId: true,
          isActive: true,
          activationStatus: true,
        },
      });
      if (!register) {
        return res.status(404).json({ message: "POS register олдсонгүй" });
      }
      if (
        !register.isActive ||
        register.activationStatus !== PosActivationStatus.APPROVED
      ) {
        return res
          .status(403)
          .json({ message: "POS register идэвхгүй эсвэл батлагдаагүй байна" });
      }
      effectiveOrganizationId = register.organizationId;
      branchId = branchId || register.branchId;
      if (branchId !== register.branchId) {
        return res.status(400).json({
          message: "Sale branchId нь register branch-тэй зөрүүтэй байна",
        });
      }
    }

    if (!effectiveOrganizationId || !branchId) {
      return res
        .status(400)
        .json({ message: "Байгууллага болон салбар шаардлагатай" });
    }

    if (actor.role !== "ADMIN") {
      const membership = await prisma.organizationMember.findFirst({
        where: {
          userId: actor.id,
          organizationId: effectiveOrganizationId,
          isActive: true,
        },
        select: { id: true },
      });
      if (!membership) {
        return res
          .status(403)
          .json({ message: "Энэ байгууллагад sale хийх эрхгүй" });
      }
    }

    const loyaltyUser = await resolveLoyaltyUser(prisma, phone);
    if (!loyaltyUser) {
      return res.status(404).json({ message: "M Point хэрэглэгч олдсонгүй" });
    }

    const balance = await getPointBalance(prisma, loyaltyUser.id);
    if (requestedPoints > balance) {
      return res.status(409).json({
        message: `M Point үлдэгдэл хүрэлцэхгүй байна. Боломжит: ${balance}`,
      });
    }

    const session = await createRedeemSession({
      organizationId: effectiveOrganizationId,
      branchId,
      registerId,
      cashierId: actor.id,
      userId: loyaltyUser.id,
      customerPhone: phone,
      requestedPoints,
      saleTotal,
      expiresAt: new Date(Date.now() + POS_LOYALTY_REDEEM_SESSION_TTL_MS),
    });

    return res.status(201).json(
      mapLoyaltyRedeemSession(session, {
        customerName: loyaltyUser.profile?.fullName || null,
        balance,
      }),
    );
  } catch (error) {
    console.error("POST /pos/loyalty/redeem-sessions error", error);
    return res
      .status(500)
      .json({ message: "M Point QR үүсгэхэд алдаа гарлаа" });
  }
});

router.get("/pos/loyalty/redeem-sessions/:id", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const sessionId = String(req.params.id || "").trim();
    const session = await selectRedeemSessionById(prisma, sessionId);
    if (!session) {
      return res.status(404).json({ message: "M Point QR session олдсонгүй" });
    }

    if (
      actor.role !== "ADMIN" &&
      !(await hasOrgMembership(actor.id, session.organizationId))
    ) {
      return res
        .status(403)
        .json({ message: "M Point QR session харах эрхгүй" });
    }

    let effectiveSession = session;
    if (
      session.status === POS_LOYALTY_REDEMPTION_STATUS.PENDING &&
      session.expiresAt.getTime() <= Date.now()
    ) {
      await updateRedeemSessionStatus(prisma, {
        id: session.id,
        status: POS_LOYALTY_REDEMPTION_STATUS.EXPIRED,
        expectedStatus: POS_LOYALTY_REDEMPTION_STATUS.PENDING,
      });
      effectiveSession = {
        ...session,
        status: POS_LOYALTY_REDEMPTION_STATUS.EXPIRED,
      };
    }

    const [balance, user] = await Promise.all([
      getPointBalance(prisma, effectiveSession.userId),
      prisma.user.findUnique({
        where: { id: effectiveSession.userId },
        select: { profile: { select: { fullName: true } } },
      }),
    ]);

    return res.json(
      mapLoyaltyRedeemSession(effectiveSession, {
        customerName: user?.profile?.fullName || null,
        balance,
      }),
    );
  } catch (error) {
    console.error("GET /pos/loyalty/redeem-sessions/:id error", error);
    return res
      .status(500)
      .json({ message: "M Point QR төлөв авахад алдаа гарлаа" });
  }
});

type PosSaleExecutionResult = { status: number; body: object };
const saleResult = (status: number, body: object): PosSaleExecutionResult => ({ status, body });

/** Internal recovery reuses the exact stock/payment/idempotency transaction.
 * The recovery option is never accepted from an HTTP request body. */
export async function executePosSale(
  body: CreateSaleBody,
  actor: AuthUser,
  ip?: string,
  recovery?: { verifiedQrInvoiceId: string; restaurantQrMenuTransaction?: Prisma.TransactionClient },
): Promise<PosSaleExecutionResult> {
  const restaurantQrMenuTransaction = recovery?.restaurantQrMenuTransaction;
  const database = restaurantQrMenuTransaction ?? prisma;
  try {
    const isSelfServiceSale =
      String(body.source || "")
        .trim()
        .toUpperCase() === "SELF_SERVICE";
    const lines = Array.isArray(body.lines) ? body.lines : [];
    const registerId = String(body.registerId || "").trim() || null;
    const organizationId = String(body.organizationId || "").trim() || null;
    const restaurantTicketId =
      String(body.restaurantTicketId || "").trim() || null;
    const requiredRegisterMode = getRequiredSaleRegisterMode({
      isSelfService: isSelfServiceSale,
      restaurantTicketId,
    });
    const clientSaleId = String(body.clientSaleId || "").trim();
    const packagingFee = roundMoney(Number(body.packagingFee || 0));

    if (isSelfServiceSale && !restaurantTicketId) {
      return saleResult(400, {
        message: "Self-service борлуулалтад рестораны захиалга шаардлагатай",
      });
    }
    if (restaurantTicketId && !registerId) {
      return saleResult(400, {
        message: "Рестораны борлуулалтад зориулалтын POS register шаардлагатай",
      });
    }

    if (!Number.isFinite(packagingFee) || packagingFee < 0) {
      return saleResult(400, {
        message: "Савны үнэ 0 буюу түүнээс их тоо байх ёстой",
      });
    }
    if (packagingFee > 0 && !restaurantTicketId) {
      return saleResult(400, {
        message: "Савны үнэ зөвхөн авч явах рестораны захиалгад нэмэгдэнэ",
      });
    }

    let idempotencyOrganizationId: string | null = null;
    if (registerId) {
      const registerForScope = await database.posRegister.findUnique({
        where: { id: registerId },
        select: { id: true, organizationId: true },
      });
      if (!registerForScope) {
        return saleResult(404, { message: "POS register олдсонгүй" });
      }
      idempotencyOrganizationId = registerForScope.organizationId;
    } else {
      idempotencyOrganizationId =
        actor.role === "ADMIN" ? organizationId : actor.organizationId;
    }

    if (!idempotencyOrganizationId) {
      return saleResult(400, { message: "idempotency organization тодорхойгүй байна" });
    }

    if (!clientSaleId) {
      return saleResult(400, { message: "clientSaleId шаардлагатай" });
    }

    const existingSale = await database.posSaleIdempotency.findFirst({
      where: {
        organizationId: idempotencyOrganizationId,
        clientSaleId,
      },
      select: { response: true },
    });
    if (existingSale?.response) {
      const existingResponse = existingSale.response as Record<string, unknown>;
      if (existingResponse.pending === true) {
        return saleResult(409, { message: "Sale request одоо боловсруулагдаж байна" });
      }
      return saleResult(200, existingSale.response as object);
    }

    const requestedClubPhone = String(body.clubMembershipPhone || "").trim();
    let clubMembership: MglClubPosMembership | null = null;
    if (requestedClubPhone) {
      const phone = normalizeCafeRegularCustomerPhone(requestedClubPhone);
      if (!phone) return saleResult(400, { message: "MGL Club утас 8 оронтой байна." });
      if (isSelfServiceSale || restaurantTicketId || body.regularCustomerPhone) {
        return saleResult(400, { message: "MGL Club хөнгөлөлтийг зөвхөн жижиглэнгийн касст дангаар хэрэглэнэ." });
      }
      if (!await isClubPosStoreEnabled(idempotencyOrganizationId)) return saleResult(403, { message: "MGL Club хөнгөлөлт энэ дэлгүүрт идэвхгүй байна." });
      clubMembership = await resolveClubPosMembership(phone);
      if (!clubMembership) return saleResult(409, { message: "MGL Club гишүүнчлэл идэвхгүй эсвэл хугацаа дууссан байна." });
    }

    const requestedRegularCustomerPhone = String(
      body.regularCustomerPhone || "",
    ).trim();
    const regularCustomerPhone = requestedRegularCustomerPhone
      ? normalizeCafeRegularCustomerPhone(requestedRegularCustomerPhone)
      : null;
    if (requestedRegularCustomerPhone && !regularCustomerPhone) {
      return saleResult(400, {
        message: "Хөнгөлөлтийн бүртгэлийн утасны дугаар 8 оронтой байна",
      });
    }

    let regularCustomer: {
      id: string;
      name: string;
      phone: string;
      discountPercent: number;
    } | null = null;
    let employeeSaleLines: SaleLineInput[] | null = null;
    if (!restaurantTicketId && clientSaleId.startsWith(RETAIL_EMPLOYEE_SALE_PREFIX)) {
      if (regularCustomerPhone || clubMembership || body.employeePriceQuoteId !== undefined) {
        return saleResult(400, { message: "Ажилтны үнэд өөр хөнгөлөлт давхар хэрэглэх боломжгүй." });
      }
      const quote = await loadRetailEmployeeQuote(database, clientSaleId, idempotencyOrganizationId, registerId, body.shiftId);
      employeeSaleLines = priceEmployeeSale(quote.lines, lines, Number(quote.discountPercent));
      regularCustomer = { ...quote.customer, discountPercent: Number(quote.discountPercent) };
    } else if (body.employeePriceQuoteId !== undefined) {
      if (!hasEmployeePricing(idempotencyOrganizationId)) return saleResult(403, { message: "Ажилтны үнэ идэвхгүй байна." });
      if (typeof body.employeePriceQuoteId !== "string" || !body.employeePriceQuoteId ||
          !restaurantTicketId || regularCustomerPhone) {
        return saleResult(400, { message: "Ажилтны үнийн баталгаажуулалт буруу байна." });
      }
      const quote = await database.posEmployeePriceQuote.findFirst({
        where: {
          id: body.employeePriceQuoteId, ticketId: restaurantTicketId,
          ticket: { organizationId: idempotencyOrganizationId },
        },
        select: { lines: true, discountPercent: true, customer: { select: { id: true, name: true, phone: true } } },
      });
      if (!quote) return saleResult(409, { message: "Энэ захиалгын ажилтны үнэ баталгаажаагүй байна." });
      employeeSaleLines = priceEmployeeSale(quote.lines, lines, Number(quote.discountPercent));
      regularCustomer = { ...quote.customer, discountPercent: Number(quote.discountPercent) };
    } else if (regularCustomerPhone) {
      const profileType = await getPosDiscountProfileType(idempotencyOrganizationId, database);
      if (!profileType) {
        return saleResult(403, {
          message: "Өөртөө үйлчлэх кассын хөнгөлөлтийн горим идэвхгүй байна",
        });
      }
      const customer = await database.cafeRegularCustomer.findUnique({
        where: {
          organizationId_normalizedPhone_profileType: {
            organizationId: idempotencyOrganizationId,
            normalizedPhone: regularCustomerPhone,
            profileType,
          },
        },
        select: {
          id: true,
          name: true,
          phone: true,
          discountPercent: true,
          isActive: true,
        },
      });
      if (!customer?.isActive) {
        return saleResult(409, {
          message: "Хөнгөлөлтийн бүртгэл идэвхгүй эсвэл олдсонгүй",
        });
      }
      regularCustomer = {
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
        discountPercent: Number(customer.discountPercent),
      };
    }

    let effectiveLines: SaleLineInput[] = employeeSaleLines ?? lines.map((line) => ({
      ...line,
      discountAmount: clubMembership
        ? mglClubPosUnitDiscount(Number(line.unitPrice || 0), clubMembership.tier)
        : regularCustomer
        ? calculateCafeRegularCustomerUnitDiscount(
            Number(line.unitPrice || 0),
            regularCustomer.discountPercent,
          )
        : isSelfServiceSale
          ? 0
          : Number(line.discountAmount || 0),
    }));

    if (!body.branchId) {
      return saleResult(400, { message: "branchId шаардлагатай" });
    }

    if (lines.length === 0) {
      return saleResult(400, { message: "Зарах барааны мөрүүд хоосон байна" });
    }

    if (restaurantTicketId && !isSelfServiceSale && !employeeSaleLines) {
      const pricingTicket = await database.restaurantTicket.findFirst({
        where: { id: restaurantTicketId, organizationId: idempotencyOrganizationId },
        select: { items: { select: { productId: true, unitPrice: true, discountPercent: true } } },
      });
      if (!pricingTicket) {
        return saleResult(404, { message: "Рестораны захиалга олдсонгүй" });
      }

      const ticketItemsByProductId = new Map(
        pricingTicket.items.map((item) => [item.productId, item]),
      );
      effectiveLines = lines.map((line) => {
        const ticketItem = ticketItemsByProductId.get(line.productId);
        if (!ticketItem) return line;

        const unitPrice = Number(ticketItem.unitPrice);
        return {
          ...line,
          unitPrice,
          discountAmount: calculateRestaurantSelectedUnitDiscount({
            unitPrice,
            discountPercent: ticketItem.discountPercent,
          }),
        };
      });
    }

    const normalizePayment = (item: SalePaymentLineInput) => {
      const method = normalizePaymentMethod(item.method);
      const cash = normalizeCashPayment(
        String(method),
        Number(item.amount),
        item.cash,
      );
      return {
        method,
        amount: Number(item.amount || 0),
        attemptId: item.attemptId,
        transactionId: item.transactionId,
        invoiceId: item.invoiceId,
        credit: item.credit,
        ...(cash ? { cash: { ...cash } } : {}),
      };
    };
    let normalizedPayments: ReturnType<typeof normalizePayment>[];
    try {
      normalizedPayments = Array.isArray(body.paymentBreakdown)
        ? body.paymentBreakdown.map(normalizePayment)
        : [];
    } catch (error: unknown) {
      return saleResult(400, {
        message:
          error instanceof Error
            ? error.message
            : "Бэлэн төлбөрийн мэдээлэл буруу",
      });
    }
    const persistedPaymentBreakdown = normalizedPayments.map((item) => ({
      method: String(item.method || "").toUpperCase(),
      amount: roundMoney(Number(item.amount || 0)),
      ...(item.attemptId ? { attemptId: String(item.attemptId) } : {}),
      ...(item.transactionId
        ? { transactionId: String(item.transactionId) }
        : {}),
      ...(item.invoiceId ? { invoiceId: String(item.invoiceId) } : {}),
      ...(item.cash ? { cash: item.cash } : {}),
    }));

    for (const item of normalizedPayments) {
      if (
        !item.method ||
        ![
          PaymentMethod.CASH,
          PaymentMethod.CARD,
          PaymentMethod.QPAY,
          PaymentMethod.CREDIT,
        ].some((allowedMethod) => allowedMethod === item.method)
      ) {
        return saleResult(400, { message: "paymentBreakdown.method буруу байна" });
      }
      const zeroEmployeeSale = item.amount === 0 && item.method === PaymentMethod.CASH &&
        normalizedPayments.length === 1 && packagingFee === 0 &&
        employeeSaleLines?.every((line) => line.unitPrice === (line.discountAmount ?? 0));
      if (!Number.isFinite(item.amount) || (item.amount <= 0 && !zeroEmployeeSale)) {
        return saleResult(400, { message: "paymentBreakdown.amount 0-оос их тоо байх ёстой" });
      }
      if (item.credit?.voucherCode !== undefined &&
          (item.method !== PaymentMethod.CREDIT || item.amount !== roundMoney(item.amount))) {
        return saleResult(400, { message: "Эрхийн бичгийн төлбөрийн мэдээлэл буруу байна." });
      }
      if (item.method === PaymentMethod.CREDIT) {
        if (
          !item.credit?.borrowerUserId ||
          !item.credit?.targetType
        ) {
          return saleResult(400, {
            message:
              "Зээлийн төлбөр дээр байгууллага/хэрэглэгчийн мэдээлэл шаардлагатай",
          });
        }
        if (
          !Number.isFinite(Number(item.credit.monthlyInterestRate)) ||
          Number(item.credit.monthlyInterestRate) !== 0.012
        ) {
          return saleResult(400, { message: "Зээлийн сарын хүү 1.2% байх ёстой" });
        }
        if (
          !Number.isFinite(Number(item.credit.totalDue)) ||
          Number(item.credit.totalDue) <= 0
        ) {
          return saleResult(400, { message: "Зээлийн нийт төлөх дүн буруу байна" });
        }
      }
    }

    const qtyByProduct = new Map<string, number>();
    for (const line of lines) {
      const qty = Number(line.qty);
      if (
        !line.productId ||
        !Number.isFinite(qty) ||
        qty <= 0 ||
        Math.abs(qty * 1_000 - Math.round(qty * 1_000)) > 0.000001
      ) {
        return saleResult(400, { message: "Мөрийн өгөгдөл буруу байна" });
      }
      qtyByProduct.set(
        line.productId,
        Math.round(((qtyByProduct.get(line.productId) || 0) + qty) * 1_000) /
          1_000,
      );
    }

    const productIds = Array.from(qtyByProduct.keys());
    const receiptNo = generatePosReceiptNumber();

    if (restaurantTicketId) {
      const [ticketForPackaging, productsForPackaging] = await Promise.all([
        database.restaurantTicket.findFirst({
          where: {
            id: restaurantTicketId,
            organizationId: idempotencyOrganizationId,
          },
          select: { orderMode: true },
        }),
        database.product.findMany({
          where: {
            id: { in: productIds },
            organizationId: idempotencyOrganizationId,
            ...(!restaurantQrMenuTransaction && { deletedAt: null, isActive: true }),
          },
          select: {
            id: true,
            takeawayPackagingFee: true,
            isSoldByPiece: true,
            pieceSmallPackSize: true,
            pieceSmallPackFee: true,
            pieceLargePackSize: true,
            pieceLargePackFee: true,
          },
        }),
      ]);
      if (
        ticketForPackaging &&
        productsForPackaging.length === productIds.length
      ) {
        const fractionalPieceProduct = productsForPackaging.find(
          (product) =>
            product.isSoldByPiece &&
            !Number.isInteger(qtyByProduct.get(product.id) || 0),
        );
        if (fractionalPieceProduct) {
          return saleResult(400, {
            message: "Ширхэгээр зарагддаг хоолны тоо бүхэл байна",
          });
        }
        const expectedPackagingFee =
          ticketForPackaging.orderMode === RestaurantOrderMode.TO_GO
            ? calculateTakeawayPackagingFee(
                productsForPackaging.map((product) => ({
                  quantity: qtyByProduct.get(product.id) || 0,
                  unitFee: Number(product.takeawayPackagingFee || 0),
                  isSoldByPiece: product.isSoldByPiece,
                  pieceSmallPackSize: product.pieceSmallPackSize,
                  pieceSmallPackFee: Number(product.pieceSmallPackFee || 0),
                  pieceLargePackSize: product.pieceLargePackSize,
                  pieceLargePackFee: Number(product.pieceLargePackFee || 0),
                })),
              )
            : 0;
        if (!moneyMatches(packagingFee, expectedPackagingFee)) {
          return saleResult(409, {
            message: `Савны үнэ шинэчлэгдсэн байна. Зөв дүн: ${expectedPackagingFee}₮`,
          });
        }
      }
    }

    const preLineTotals = effectiveLines.map((line) => calculatePosLineAmounts({
      unitPrice: Number(line.unitPrice || 0), qty: Number(line.qty || 0),
      discountAmount: Number(line.discountAmount || 0),
    }));
    const expectedGrandTotal = roundMoney(
      preLineTotals.reduce((sum, line) => sum + line.lineTotal, 0) + packagingFee,
    );
    const paymentTotal = roundMoney(
      normalizedPayments.reduce(
        (sum, item) => sum + Number(item.amount || 0),
        0,
      ),
    );
    const loyaltyMode = String(body.loyalty?.mode || "NONE").toUpperCase();
    const loyaltyPhone = normalizeLoyaltyPhone(body.loyalty?.phone);
    const requestedRedeemPoints =
      loyaltyMode === "REDEEM"
        ? Math.max(0, Math.floor(Number(body.loyalty?.redeemPoints || 0)))
        : 0;
    const loyaltyRedeemSessionId =
      loyaltyMode === "REDEEM"
        ? String(body.loyalty?.redeemSessionId || "").trim()
        : "";
    const expectedPayableTotal = roundMoney(
      Math.max(0, expectedGrandTotal - requestedRedeemPoints),
    );
    const creditLines = normalizedPayments.filter(
      (item) => item.method === PaymentMethod.CREDIT,
    );
    if (creditLines.length > 1) {
      return saleResult(400, {
        message: "Нэг борлуулалтад нэг зээлдэгчийн нэг зээлийн төлөлт бүртгэнэ. Зээлийн мөрүүдээ нэгтгэнэ үү.",
      });
    }
    const creditPrincipal = roundMoney(
      creditLines.reduce((sum, item) => sum + Number(item.amount || 0), 0),
    );
    const primaryCredit = creditLines[0]?.credit || null;
    const voucherCode = primaryCredit?.voucherCode;
    let creditWorkDetails: ReturnType<typeof parseCreditWorkDetails> = {};
    try {
      if (primaryCredit)
        creditWorkDetails = parseCreditWorkDetails(primaryCredit);
    } catch (error) {
      return saleResult(400, {
          message:
            error instanceof Error
              ? error.message
              : "Ажлын мэдээлэл буруу байна",
        });
    }

    const creditTermMonths = Math.max(
      1,
      Math.floor(Number(primaryCredit?.termMonths || 1)),
    );
    const creditDueDate = primaryCredit
      ? resolvePosCreditDueDate({
          principalAmount: creditPrincipal,
          monthlyInterestRate: primaryCredit.monthlyInterestRate,
          termMonths: creditTermMonths,
          dueDate: primaryCredit.dueDate,
          createdAt: new Date(),
        })
      : null;

    if (!["NONE", "EARN", "REDEEM"].includes(loyaltyMode)) {
      return saleResult(400, { message: "M Point сонголт буруу байна" });
    }

    if (loyaltyMode !== "NONE" && loyaltyPhone.length < 6) {
      return saleResult(400, { message: "M Point-д хэрэглэгчийн утас шаардлагатай" });
    }

    if (loyaltyMode === "REDEEM" && requestedRedeemPoints <= 0) {
      return saleResult(400, { message: "Хасуулах M Point 0-оос их байх ёстой" });
    }

    if (loyaltyMode === "REDEEM" && !loyaltyRedeemSessionId) {
      return saleResult(409, { message: "M Point app QR confirmation required" });
    }

    if (!moneyMatches(paymentTotal, expectedPayableTotal)) {
      return saleResult(400, {
        message: `Payment total (${paymentTotal}) нь төлөх дүн (${expectedPayableTotal})-тай таарахгүй байна`,
      });
    }

    const recordSale = async (tx: Prisma.TransactionClient) => {
        let register: {
          id: string;
          branchId: string;
          organizationId: string;
          mode: "RETAIL" | "RESTAURANT" | "SELF_SERVICE";
          activationStatus: PosActivationStatus;
          isActive: boolean;
          ebarimtEnabled: boolean;
        } | null = null;

        if (registerId) {
          // Serialize legacy shift-to-register assignment against opening a new
          // shift on the same register.
          await tx.$queryRaw`
          SELECT "id"
          FROM "PosRegister"
          WHERE "id" = ${registerId}
          FOR UPDATE
        `;
          register = await tx.posRegister.findUnique({
            where: { id: registerId },
            select: {
              id: true,
              branchId: true,
              organizationId: true,
              mode: true,
              activationStatus: true,
              isActive: true,
              ebarimtEnabled: true,
            },
          });
          if (!register) throw toApiError(404, "POS register олдсонгүй");
          if (
            !register.isActive ||
            register.activationStatus !== PosActivationStatus.APPROVED
          ) {
            throw toApiError(
              403,
              "POS register идэвхгүй эсвэл батлагдаагүй байна",
            );
          }
          if (register.branchId !== body.branchId) {
            throw toApiError(
              400,
              "Sale branchId нь register branch-тай зөрүүтэй байна",
            );
          }
          if (
            !canUsePosRegisterForMode(register.mode, requiredRegisterMode)
          ) {
            throw toApiError(
              409,
              `Энэ нь ${register.mode} төрлийн касс байна. ${requiredRegisterMode} борлуулалт бүртгэх боломжгүй.`,
            );
          }
          if (organizationId && register.organizationId !== organizationId) {
            throw toApiError(
              400,
              "Sale organizationId нь register organization-тай зөрүүтэй байна",
            );
          }
        }

        const effectiveOrganizationId =
          register?.organizationId ||
          organizationId ||
          actor.organizationId ||
          null;

        if (!effectiveOrganizationId) {
          throw toApiError(400, "Sale organizationId тодорхойгүй байна");
        }

        if (actor.role !== "ADMIN") {
          const saleMembership = await tx.organizationMember.findFirst({
            where: {
              userId: actor.id,
              organizationId: effectiveOrganizationId,
              isActive: true,
            },
            select: { id: true },
          });
          if (!saleMembership) {
            throw toApiError(403, "Өөр байгууллагын sale хийх боломжгүй");
          }
        }

        await lockOrganizationInventory(tx, effectiveOrganizationId);
        const creditIdentity = primaryCredit ? await resolveCreditBorrowerIdentity(tx, primaryCredit) : null;
        if (creditIdentity) {
          normalizedPayments = normalizedPayments.map(item => {
            if (item.method !== PaymentMethod.CREDIT || !item.credit) return item;
            // The scan credential must not enter the receipt, audit log or retry response.
            const { voucherCode: _code, ...credit } = item.credit;
            return { ...item, credit: { ...credit, ...creditIdentity,
                borrowerEmail: creditIdentity.borrowerEmail ?? undefined,
                employeeId: creditIdentity.employeeId ?? undefined,
                employeeName: creditIdentity.employeeName ?? undefined,
              } };
          });
        }
        const suppliedCardIds = normalizedPayments.filter(line => line.method === PaymentMethod.CARD)
          .map(line => String(line.attemptId || line.transactionId || ""));
        const unresolvedCard = await tx.cardPaymentAttempt.findFirst({ where: {
          organizationId: effectiveOrganizationId, consumedAt: null,
          status: { in: [PosPaymentStatus.PENDING, PosPaymentStatus.FAILED, PosPaymentStatus.APPROVED] },
          NOT: { id: { in: suppliedCardIds } },
          OR: [
            { providerPayload: { path: ["checkout", "clientSaleId"], equals: clientSaleId } },
            { providerPayload: { path: ["deferredCheckout", "clientSaleId"], equals: clientSaleId } },
            { providerPayload: { path: ["saleIdentity", "clientSaleId"], equals: clientSaleId } },
            ...(body.restaurantTicketId ? [
              { providerPayload: { path: ["saleIdentity", "restaurantTicketId"], equals: body.restaurantTicketId } },
              { providerPayload: { path: ["deferredCheckout", "restaurantTicketId"], equals: body.restaurantTicketId } },
            ] : []),
          ],
        } });
        if (unresolvedCard) throw toApiError(409, "Энэ сагсны картын төлбөр бүртгэлтэй. Давхар төлбөр бүртгэхгүй.");
        const suppliedQrIds = normalizedPayments.filter(line => line.method === PaymentMethod.QPAY)
          .map(line => String(line.invoiceId || ""));
        const otherQrPayments = await tx.qPayInvoice.findMany({ where: {
          organizationId: effectiveOrganizationId, consumedAt: null, saleReference: null,
          status: { in: [PosQPayStatus.PENDING, PosQPayStatus.PAID, PosQPayStatus.EXPIRED] },
          NOT: { id: { in: suppliedQrIds } },
          webhookPayload: { path: ["checkout", "clientSaleId"], equals: clientSaleId },
        }, select: { status: true, webhookPayload: true } });
        if (otherQrPayments.some(invoice => invoice.status !== PosQPayStatus.EXPIRED || !isQrCancellationConfirmed(invoice.webhookPayload))) {
          throw toApiError(409, "Энэ сагсны QR төлбөрийн эцсийн төлөв баталгаажаагүй байна. Төлбөрийг тулгаж шалгана уу.");
        }
        await assertProductInventoryOwnership(tx, productIds);

        const resolvedShiftId = String(body.shiftId || "").trim();
        if (!resolvedShiftId) {
          throw toApiError(
            409,
            "Борлуулалт бүртгэхийн өмнө кассын ээлжээ нээнэ үү",
          );
        }

        // Serialize sale creation against shift closure before mutating inventory
        // or consuming external payment attempts.
        await tx.$queryRaw`
        SELECT "id"
        FROM "PosShift"
        WHERE "id" = ${resolvedShiftId}
        FOR UPDATE
      `;
        const activeShift = await tx.posShift.findUnique({
          where: { id: resolvedShiftId },
          select: {
            id: true,
            mode: true,
            status: true,
            organizationId: true,
            branchId: true,
            registerId: true,
            cashierId: true,
            note: true,
          },
        });
        if (!activeShift) {
          throw toApiError(404, "Кассын ээлж олдсонгүй");
        }
        const recoveryInvoiceId = recovery?.verifiedQrInvoiceId;
        let closedShiftQrRecovery = false;
        if (recoveryInvoiceId && normalizedPayments.length === 1 &&
            normalizedPayments[0]?.method === PaymentMethod.QPAY &&
            normalizedPayments[0].invoiceId === recoveryInvoiceId &&
            !restaurantTicketId && !isSelfServiceSale && loyaltyMode === "NONE") {
          const invoice = await tx.qPayInvoice.findUnique({ where: { id: recoveryInvoiceId } });
          const frozen = invoice ? checkoutFromPayload(invoice.webhookPayload) : null;
          closedShiftQrRecovery = Boolean(invoice && frozen && invoice.status === PosQPayStatus.PAID &&
            invoice.organizationId === effectiveOrganizationId && invoice.registerId === registerId &&
            invoice.initiatedById === actor.id && !invoice.consumedAt && !invoice.saleReference &&
            moneyMatches(Number(invoice.amount), normalizedPayments[0].amount) &&
            sameCheckout(frozen, { clientSaleId, branchId: body.branchId!, shiftId: activeShift.id, lines: effectiveLines }));
        }
        if (activeShift.status !== ShiftStatus.OPEN &&
            !(activeShift.status === ShiftStatus.CLOSED && (closedShiftQrRecovery || restaurantQrMenuTransaction))) {
          throw toApiError(409, "Энэ ээлж хаагдсан байна. Шинэ ээлж нээнэ үү");
        }
        if (!isSelfServiceSale && activeShift.cashierId !== actor.id) {
          throw toApiError(
            403,
            "Зөвхөн өөрийн нээлттэй ээлж дээр борлуулалт бүртгэнэ",
          );
        }
        if (
          isSelfServiceSale &&
          (activeShift.note !== SELF_SERVICE_SHIFT_NOTE ||
            activeShift.registerId !== null)
        ) {
          throw toApiError(
            409,
            "Self-service борлуулалтын дотоод ээлж буруу байна",
          );
        }
        if (
          !isSelfServiceSale &&
          activeShift.note === SELF_SERVICE_SHIFT_NOTE
        ) {
          throw toApiError(
            409,
            "Self-service дотоод ээлжийг энгийн кассанд ашиглах боломжгүй",
          );
        }
        if (activeShift.mode !== requiredRegisterMode) {
          throw toApiError(
            409,
            `Энэ ээлж ${activeShift.mode} төрөлтэй байна. ${requiredRegisterMode} борлуулалт бүртгэх боломжгүй.`,
          );
        }
        if (
          activeShift.organizationId !== effectiveOrganizationId ||
          activeShift.branchId !== body.branchId
        ) {
          throw toApiError(
            400,
            "Ээлжийн байгууллага эсвэл салбар борлуулалттай зөрүүтэй байна",
          );
        }
        if (
          registerId &&
          activeShift.registerId &&
          activeShift.registerId !== registerId
        ) {
          throw toApiError(400, "Ээлж өөр POS касс дээр нээгдсэн байна");
        }
        if (registerId && !activeShift.registerId && !isSelfServiceSale) {
          const conflictingShift = await tx.posShift.findFirst({
            where: {
              id: { not: activeShift.id },
              registerId,
              status: ShiftStatus.OPEN,
            },
            select: { id: true },
          });
          if (conflictingShift) {
            throw toApiError(
              409,
              "Энэ POS касс дээр өөр кассчны нээлттэй ээлж байна",
            );
          }
          await tx.posShift.update({
            where: { id: activeShift.id },
            data: { registerId },
          });
        }

        let restaurantTicketForSale: Prisma.RestaurantTicketGetPayload<{
          include: { items: true };
        }> | null = null;

        if (restaurantTicketId) {
          const restaurantTicket = await tx.restaurantTicket.findUnique({
            where: { id: restaurantTicketId },
            include: { items: true },
          });
          if (!restaurantTicket) {
            throw toApiError(404, "Рестораны ticket олдсонгүй");
          }
          if (
            restaurantTicket.organizationId !== effectiveOrganizationId ||
            restaurantTicket.branchId !== body.branchId ||
            restaurantTicket.shiftId !== activeShift.id
          ) {
            throw toApiError(
              400,
              "Рестораны ticket байгууллага, салбар эсвэл ээлжтэй зөрүүтэй байна",
            );
          }
          if (
            !["OPEN", "KITCHEN", "READY", "SERVED"].includes(
              restaurantTicket.status,
            )
          ) {
            throw toApiError(409, "Рестораны ticket аль хэдийн хаагдсан байна");
          }
          if (restaurantTicket.posSaleId) {
            throw toApiError(
              409,
              "Рестораны ticket аль хэдийн төлөгдсөн байна",
            );
          }
          if (
            packagingFee > 0 &&
            restaurantTicket.orderMode !== RestaurantOrderMode.TO_GO
          ) {
            throw toApiError(
              400,
              "Савны үнэ зөвхөн авч явах захиалгад нэмэгдэнэ",
            );
          }

          const ticketQtyByProduct = new Map(
            restaurantTicket.items.map((item) => [item.productId, item.qty]),
          );
          if (
            ticketQtyByProduct.size !== qtyByProduct.size ||
            Array.from(qtyByProduct).some(
              ([productId, qty]) => ticketQtyByProduct.get(productId) !== qty,
            )
          ) {
            throw toApiError(
              409,
              "Төлбөрийн бараанууд рестораны ticket-тэй таарахгүй байна",
            );
          }
          restaurantTicketForSale = restaurantTicket;
        }

        await tx.posSaleIdempotency.create({
          data: {
            clientSaleId,
            receiptNo,
            organizationId: effectiveOrganizationId,
            registerId,
            response: { pending: true },
          },
        });

        const voucher = voucherCode !== undefined
          ? await applyCreditVoucher(tx, voucherCode, actor, register, creditIdentity, creditPrincipal)
          : null;

        const products = await tx.product.findMany({
          where: {
            id: { in: productIds },
            ...(restaurantQrMenuTransaction
              ? { organizationId: effectiveOrganizationId }
              : { deletedAt: null, isActive: true }),
          },
          select: {
            id: true,
            name: true,
            sku: true,
            barcode: true,
            stock: true,
            isRestaurantMenuItem: true,
            takeawayPackagingFee: true,
            isSoldByPiece: true,
            pieceSmallPackSize: true,
            pieceSmallPackFee: true,
            pieceLargePackSize: true,
            pieceLargePackFee: true,
            unit: true,
            organizationId: true,
            taxType: true,
            cityTaxRate: true,
            classificationCode: true,
            taxProductCode: true,
            price: true,
            wholesalePrice: true,
            orderPrice: true,
            costPrice: true,
          },
        });

        if (products.length !== productIds.length) {
          throw toApiError(404, "Зарим бараа олдсонгүй");
        }

        if (register?.organizationId) {
          for (const product of products) {
            if (product.organizationId !== register.organizationId) {
              throw toApiError(
                400,
                `"${product.name}" бараа энэ POS register-ийн байгууллагад хамаарахгүй байна`,
              );
            }
          }
        }

        const fractionalPieceProduct = products.find(
          (product) =>
            product.isSoldByPiece &&
            !Number.isInteger(qtyByProduct.get(product.id) || 0),
        );
        if (fractionalPieceProduct) {
          throw toApiError(400, "Ширхэгээр зарагддаг хоолны тоо бүхэл байна");
        }

        const expectedPackagingFee =
          restaurantTicketForSale?.orderMode === RestaurantOrderMode.TO_GO
            ? calculateTakeawayPackagingFee(
                products.map((product) => ({
                  quantity: qtyByProduct.get(product.id) || 0,
                  unitFee: Number(product.takeawayPackagingFee || 0),
                  isSoldByPiece: product.isSoldByPiece,
                  pieceSmallPackSize: product.pieceSmallPackSize,
                  pieceSmallPackFee: Number(product.pieceSmallPackFee || 0),
                  pieceLargePackSize: product.pieceLargePackSize,
                  pieceLargePackFee: Number(product.pieceLargePackFee || 0),
                })),
              )
            : 0;
        if (!moneyMatches(packagingFee, expectedPackagingFee)) {
          throw toApiError(
            409,
            `Савны үнэ шинэчлэгдсэн байна. Зөв дүн: ${expectedPackagingFee}₮`,
          );
        }

        const packagingProduct =
          packagingFee > 0
            ? await tx.product.upsert({
                where: {
                  organizationId_sku: {
                    organizationId: effectiveOrganizationId,
                    sku: SELF_SERVICE_TAKEAWAY_PACKAGING_SKU,
                  },
                },
                update: {
                  name: "Савны үнэ",
                  description: "Авч явах захиалгын автомат савлагааны төлбөр",
                  unit: "pcs",
                  price: packagingFee,
                  taxType: "VAT_ABLE",
                  cityTaxRate: 0,
                  classificationCode:
                    EBARIMT_RESTAURANT_SELF_SERVICE_CLASSIFICATION_CODE,
                  taxProductCode: null,
                  isRestaurantMenuItem: false,
                  menuCategory: null,
                  kitchenStation: null,
                  preparationMinutes: null,
                  supplyType: "CHINA_PREORDER",
                  isActive: true,
                  deletedAt: null,
                },
                create: {
                  organizationId: effectiveOrganizationId,
                  name: "Савны үнэ",
                  description: "Авч явах захиалгын автомат савлагааны төлбөр",
                  sku: SELF_SERVICE_TAKEAWAY_PACKAGING_SKU,
                  unit: "pcs",
                  price: packagingFee,
                  stock: 0,
                  taxType: "VAT_ABLE",
                  cityTaxRate: 0,
                  classificationCode:
                    EBARIMT_RESTAURANT_SELF_SERVICE_CLASSIFICATION_CODE,
                  taxProductCode: null,
                  isRestaurantMenuItem: false,
                  supplyType: "CHINA_PREORDER",
                  isActive: true,
                },
                select: {
                  id: true,
                  name: true,
                  sku: true,
                  barcode: true,
                  stock: true,
                  isRestaurantMenuItem: true,
                  takeawayPackagingFee: true,
                  isSoldByPiece: true,
                  pieceSmallPackSize: true,
                  pieceSmallPackFee: true,
                  pieceLargePackSize: true,
                  pieceLargePackFee: true,
                  unit: true,
                  organizationId: true,
                  taxType: true,
                  cityTaxRate: true,
                  classificationCode: true,
                  taxProductCode: true,
                  price: true,
                  wholesalePrice: true,
                  orderPrice: true,
                  costPrice: true,
                },
              })
            : null;
        const saleProducts = packagingProduct
          ? [...products, packagingProduct]
          : products;
        const saleLines: SaleLineInput[] = packagingProduct
          ? [
              ...effectiveLines,
              {
                productId: packagingProduct.id,
                qty: 1,
                unitPrice: packagingFee,
                discountAmount: 0,
                taxRate: 10,
              },
            ]
          : effectiveLines;

        const cardLines = normalizedPayments.filter(
          (item) => item.method === PaymentMethod.CARD,
        );
        const qpayLines = normalizedPayments.filter(
          (item) => item.method === PaymentMethod.QPAY,
        );

        const cardAttemptMap = new Map<
          string,
          { traceno: string | null; terminalId: string }
        >();
        let cardCheckout: CardCheckout | null = null;
        for (const cardLine of cardLines) {
          const attemptId = String(
            cardLine.attemptId || cardLine.transactionId || "",
          ).trim();
          if (!attemptId) {
            throw toApiError(
              400,
              "CARD payment line дээр attemptId шаардлагатай",
            );
          }

          const attempt = await tx.cardPaymentAttempt.findUnique({
            where: { id: attemptId },
          });
          if (!attempt)
            throw toApiError(404, `Card attempt олдсонгүй: ${attemptId}`);
          cardAttemptMap.set(attemptId, {
            traceno: attempt.traceno,
            terminalId: attempt.terminalId,
          });
          if (attempt.status !== PosPaymentStatus.APPROVED) {
            throw toApiError(
              409,
              `Card attempt ${attemptId} approved биш байна`,
            );
          }
          const attemptPayload = attempt.providerPayload as Prisma.JsonObject | null;
          const identity = (attemptPayload?.saleIdentity || attemptPayload?.deferredCheckout) as Prisma.JsonObject | undefined;
          if (identity && (identity.clientSaleId !== clientSaleId ||
              (identity.restaurantTicketId && identity.restaurantTicketId !== body.restaurantTicketId))) {
            throw toApiError(409, "Картын төлбөр анхны захиалгатай таарахгүй байна.");
          }
          const frozen = checkoutFromPayload(attempt.providerPayload);
          if (frozen) {
            const submitted = { clientSaleId, branchId: body.branchId!, shiftId: activeShift.id, lines: effectiveLines };
            if (!sameCheckout(frozen, submitted)) throw toApiError(409, "Борлуулалтын сагс төлбөр эхэлсэн сагстай таарахгүй байна");
            cardCheckout = frozen;
          }
          if (attempt.saleReference || attempt.consumedAt) {
            throw toApiError(
              409,
              `Card attempt ${attemptId} аль хэдийн ашиглагдсан байна`,
            );
          }
          if (!moneyMatches(Number(attempt.amount), cardLine.amount)) {
            throw toApiError(
              400,
              `Card attempt ${attemptId} amount зөрүүтэй байна`,
            );
          }
          if (
            registerId &&
            attempt.registerId &&
            attempt.registerId !== registerId
          ) {
            throw toApiError(
              400,
              `Card attempt ${attemptId} register зөрүүтэй байна`,
            );
          }
          if (
            !attempt.organizationId ||
            attempt.organizationId !== effectiveOrganizationId
          ) {
            throw toApiError(
              400,
              `Card attempt ${attemptId} organization зөрүүтэй байна`,
            );
          }
        }

        for (const qpayLine of qpayLines) {
          const invoiceId = String(qpayLine.invoiceId || "").trim();
          if (!invoiceId) {
            throw toApiError(
              400,
              "QPAY payment line дээр invoiceId шаардлагатай",
            );
          }

          const invoice = await tx.qPayInvoice.findUnique({
            where: { id: invoiceId },
          });
          if (!invoice)
            throw toApiError(404, `Minu invoice олдсонгүй: ${invoiceId}`);
          if (invoice.status !== PosQPayStatus.PAID) {
            throw toApiError(409, `Minu invoice ${invoiceId} paid биш байна`);
          }
          const invoicePayload =
            invoice.webhookPayload && typeof invoice.webhookPayload === "object" && !Array.isArray(invoice.webhookPayload)
              ? invoice.webhookPayload
              : {};
          if (invoicePayload.source === "RESTAURANT_QR_MENU" &&
              (!restaurantQrMenuTransaction || invoiceId !== recovery?.verifiedQrInvoiceId ||
                invoicePayload.shiftId !== activeShift.id || invoice.initiatedById !== actor.id)) {
            throw toApiError(409, "QR менюгийн төлбөрийг анхны захиалгаар нь бүртгэнэ.");
          }
          const frozen = checkoutFromPayload(invoice.webhookPayload);
          if (frozen) {
            const submitted = { clientSaleId, branchId: body.branchId!, shiftId: activeShift.id, lines: effectiveLines };
            if (!sameCheckout(frozen, submitted)) {
              throw toApiError(409, "Борлуулалтын сагс QR төлбөр эхэлсэн сагстай таарахгүй байна");
            }
            cardCheckout = frozen;
          }
          if (invoice.saleReference || invoice.consumedAt) {
            throw toApiError(
              409,
              `Minu invoice ${invoiceId} аль хэдийн ашиглагдсан байна`,
            );
          }
          if (!moneyMatches(Number(invoice.amount), qpayLine.amount)) {
            throw toApiError(
              400,
              `Minu invoice ${invoiceId} amount зөрүүтэй байна`,
            );
          }
          if (
            registerId &&
            invoice.registerId &&
            invoice.registerId !== registerId
          ) {
            throw toApiError(
              400,
              `Minu invoice ${invoiceId} register зөрүүтэй байна`,
            );
          }
          if (
            !invoice.organizationId ||
            invoice.organizationId !== effectiveOrganizationId
          ) {
            throw toApiError(
              400,
              `Minu invoice ${invoiceId} organization зөрүүтэй байна`,
            );
          }
        }

        for (const product of products) {
          const requestedQty = qtyByProduct.get(product.id) || 0;
          const measureUnit = normalizePosMeasureUnit(product.unit);
          if (measureUnit === "pcs" && !Number.isInteger(requestedQty)) {
            throw toApiError(
              400,
              `"${product.name}" барааг бүхэл ширхэгээр борлуулна`,
            );
          }
          const requestedStock = toPosStoredStockQuantity(
            requestedQty,
            measureUnit,
          );
          if (!product.isRestaurantMenuItem && product.stock < requestedStock) {
            throw toApiError(
              409,
              `"${product.name}" барааны нөөц хүрэлцэхгүй (үлдэгдэл: ${formatPosQuantity(
                fromPosStoredStockQuantity(product.stock, measureUnit),
                measureUnit,
              )})`,
            );
          }
        }

        const allocatedCostByProduct = new Map<string, number | null>();
        for (const [productId, qty] of qtyByProduct) {
          const product = products.find((item) => item.id === productId);
          if (!product) {
            throw toApiError(404, "Бараа олдсонгүй");
          }
          if (isSelfServiceSale && restaurantTicketForSale?.tableId !== null) {
            throw toApiError(
              409,
              "Self-service борлуулалт ширээний захиалга дээр үүсэх боломжгүй",
            );
          }
          if (product.isRestaurantMenuItem) {
            allocatedCostByProduct.set(productId, null);
            continue;
          }
          const warehouseId = await resolveOrgWarehouse(
            tx,
            effectiveOrganizationId,
            productId,
          );

          const adjustment = await adjustStock(tx, {
            ...(cardCheckout ? { cardCheckout: { organizationId: effectiveOrganizationId, clientSaleId } } : {}),
            productId,
            warehouseId: warehouseId ?? undefined,
            branchId: body.branchId,
            change: -toPosStoredStockQuantity(qty, product.unit),
            reason: InventoryReason.ORDER,
            note: body.note || "POS sale",
            createdById: actor?.id || null,
            referenceId: receiptNo,
            referenceType: "POS_SALE",
          });
          allocatedCostByProduct.set(productId, adjustment.allocatedCost);
        }

        for (const cardLine of cardLines) {
          const attemptId = String(
            cardLine.attemptId || cardLine.transactionId || "",
          ).trim();
          const claimed = await tx.cardPaymentAttempt.updateMany({
            where: {
              id: attemptId,
              organizationId: effectiveOrganizationId,
              status: PosPaymentStatus.APPROVED,
              saleReference: null,
              consumedAt: null,
            },
            data: {
              saleReference: receiptNo,
              consumedAt: new Date(),
            },
          });
          if (claimed.count !== 1) {
            throw toApiError(409, "Картын төлбөр аль хэдийн ашиглагдсан байна. Борлуулалтын түүхээ шалгана уу.");
          }
        }

        for (const qpayLine of qpayLines) {
          const invoiceId = String(qpayLine.invoiceId || "").trim();
          const claimed = await tx.qPayInvoice.updateMany({
            where: {
              id: invoiceId,
              status: PosQPayStatus.PAID,
              saleReference: null,
              consumedAt: null,
            },
            data: {
              saleReference: receiptNo,
              consumedAt: new Date(),
            },
          });
          if (claimed.count !== 1) {
            throw toApiError(
              409,
              "QR төлбөр өөр борлуулалтад ашиглагдсан байна",
            );
          }
        }

        const multiPriceSetting = await tx.siteSetting.findUnique({
          where: {
            key: `multi-price-sales-enabled-${effectiveOrganizationId}`,
          },
          select: { value: true },
        });
        const multiPriceEnabled = ["1", "true", "on", "yes"].includes(
          String(multiPriceSetting?.value || "")
            .trim()
            .toLowerCase(),
        );

        if (clubMembership) {
          const current = await resolveClubPosMembership(clubMembership.phone, tx);
          if (!await isClubPosStoreEnabled(effectiveOrganizationId, tx) || !current || current.tier !== clubMembership.tier) {
            throw toApiError(409, "MGL Club эрх өөрчлөгдсөн байна. Гишүүнчлэлээ дахин шалгана уу.");
          }
        }

        const lineDetails = saleLines.map((line) => {
          const product = saleProducts.find(
            (item: (typeof products)[number]) => item.id === line.productId,
          );
          const discount = clubMembership
            ? mglClubPosUnitDiscount(Number(line.unitPrice), clubMembership.tier)
            : Number(line.discountAmount || 0);
          if (clubMembership && !moneyMatches(Number(line.discountAmount || 0), discount)) {
            throw toApiError(409, "MGL Club хөнгөлөлтийн дүн зөрүүтэй байна. Сагсаа дахин шалгана уу.");
          }
          const priceType =
            line.priceType === "WHOLESALE" || line.priceType === "ORDER"
              ? line.priceType
              : "UNIT";
          if (!cardCheckout && !multiPriceEnabled && priceType !== "UNIT") {
            throw toApiError(
              403,
              "Олон төрлийн борлуулалтын үнэ энэ байгууллагад идэвхгүй байна",
            );
          }
          const frozenPrice = restaurantQrMenuTransaction || employeeSaleLines
            ? Number(line.unitPrice)
            : cardCheckout?.lines.find(item => item.productId === line.productId)?.unitPrice;
          const configuredPrice = frozenPrice ?? (
            priceType === "WHOLESALE"
              ? product?.wholesalePrice
              : priceType === "ORDER"
                ? product?.orderPrice
                : product?.price);
          if (configuredPrice == null) {
            throw toApiError(
              400,
              `"${product?.name || line.productId}" бараанд сонгосон үнэ тохируулагдаагүй байна`,
            );
          }
          const unitPrice = Number(configuredPrice);
          if (!moneyMatches(Number(line.unitPrice), unitPrice)) {
            throw toApiError(
              409,
              `"${product?.name || line.productId}" барааны үнэ шинэчлэгдсэн байна. Сагсаа дахин ачаална уу`,
            );
          }
          const measureUnit = normalizePosMeasureUnit(product?.unit);
          const qty = roundPosQuantity(Number(line.qty || 0), measureUnit);
          const taxType = product?.taxType || "VAT_ABLE";
          const taxRate = taxType === "VAT_ABLE" ? 10 : 0;
          const cityTaxRate = Number(product?.cityTaxRate || 0);
          const { subTotal, discountTotal, lineTotal } = calculatePosLineAmounts({
            unitPrice, qty, discountAmount: discount,
          });
          const taxable = lineTotal;
          const cityTaxAmount = roundMoney(
            cityTaxRate > 0 ? taxable * (cityTaxRate / (100 + cityTaxRate)) : 0,
          );
          const taxAmount = calculatePosInclusiveVat(
            [{ totalAmount: taxable, totalCityTax: cityTaxAmount }], true, taxType,
          ).totalVAT;
          const totalProductQty = qtyByProduct.get(line.productId) || qty;
          const allocatedCost = allocatedCostByProduct.get(line.productId);
          const fallbackUnitCost =
            product?.costPrice == null ? null : Number(product.costPrice);
          const { unitCost, costTotal } = resolvePosSaleLineCost({
            allocatedCost,
            totalProductQuantity: totalProductQty,
            lineQuantity: qty,
            fallbackUnitCost,
          });

          return {
            productId: line.productId,
            productName: (restaurantQrMenuTransaction && restaurantTicketForSale?.items.find(item => item.productId === line.productId)?.productName)
              || product?.name || line.productId,
            productSku: product?.sku || null,
            productBarcode: product?.barcode || null,
            qty,
            unitPrice,
            subTotal,
            priceType,
            taxAmount,
            taxType,
            taxRate,
            cityTaxRate,
            cityTaxAmount,
            classificationCode: product?.classificationCode || "6212991",
            taxProductCode: product?.taxProductCode || null,
            measureUnit,
            discount: discountTotal,
            lineTotal,
            unitCost,
            costTotal,
          };
        });

        const subTotal = lineDetails.reduce(
          (sum, line) => sum + line.subTotal,
          0,
        );
        const taxGroups = new Map<string, { totalAmount: number; totalCityTax: number }[]>();
        for (const line of lineDetails) {
          const group = taxGroups.get(line.taxType) || [];
          group.push({ totalAmount: line.lineTotal, totalCityTax: line.cityTaxAmount });
          taxGroups.set(line.taxType, group);
        }
        const taxTotal = roundMoney(Array.from(taxGroups, ([taxType, items]) =>
          calculatePosInclusiveVat(items, true, taxType).totalVAT,
        ).reduce((sum, amount) => sum + amount, 0));
        const discountTotal = roundMoney(lineDetails.reduce((sum, line) => sum + line.discount, 0));
        const grandTotal = roundMoney(lineDetails.reduce((sum, line) => sum + line.lineTotal, 0));

        const paymentMethodSummary = (() => {
          const methods = Array.from(
            new Set(normalizedPayments.map((item) => item.method)),
          );
          return methods.length === 1 ? methods[0] : "MIXED";
        })();

        // Create structured PosSale + PosSaleLine records
        const posSale = await tx.posSale.create({
          data: {
            receiptNo,
            organizationId: effectiveOrganizationId,
            branchId: body.branchId!,
            registerId: registerId || undefined,
            shiftId: resolvedShiftId,
            cashierId: actor.id,
            cafeRegularCustomerId: regularCustomer?.id || undefined,
            paymentMethod: paymentMethodSummary || "CASH",
            paymentBreakdown: persistedPaymentBreakdown,
            subtotal: subTotal,
            taxTotal,
            discountTotal,
            grandTotal,
            note: body.note || null,
            lines: {
              create: lineDetails.map((ld) => ({
                productId: ld.productId,
                productName: ld.productName,
                productSku: ld.productSku,
                productBarcode: ld.productBarcode,
                qty: ld.qty,
                unitPrice: ld.unitPrice,
                priceType: ld.priceType,
                taxAmount: ld.taxAmount,
                taxType: ld.taxType,
                taxRate: ld.taxRate,
                cityTaxRate: ld.cityTaxRate,
                cityTaxAmount: ld.cityTaxAmount,
                classificationCode: ld.classificationCode,
                taxProductCode: ld.taxProductCode,
                measureUnit: ld.measureUnit,
                discount: ld.discount,
                lineTotal: ld.lineTotal,
                unitCost: ld.unitCost,
                costTotal: ld.costTotal,
              })),
            },
          },
          select: { id: true },
        });

        await capturePosRecipeSnapshots(tx, posSale.id);

        if (regularCustomer) {
          await tx.cafeRegularCustomer.update({
            where: { id: regularCustomer.id },
            data: { lastUsedAt: new Date() },
          });
        }

        if (restaurantTicketId && restaurantTicketForSale) {
          const unsentItems = restaurantTicketForSale.items
            .map((item) => ({ item, qty: item.qty - item.sentQty }))
            .filter(({ qty }) => qty > 0);

          if (unsentItems.length > 0) {
            const itemsByStation = new Map<string, typeof unsentItems>();
            for (const unsentItem of unsentItems) {
              const station = unsentItem.item.kitchenStation || "HOT_KITCHEN";
              const stationItems = itemsByStation.get(station) || [];
              stationItems.push(unsentItem);
              itemsByStation.set(station, stationItems);
            }

            await Promise.all(
              [...itemsByStation.values()].map((stationItems) =>
                tx.kitchenTicket.create({
                  data: {
                    kitchenTicketNo: generateKitchenTicketNumber(),
                    organizationId: restaurantTicketForSale!.organizationId,
                    branchId: restaurantTicketForSale!.branchId,
                    restaurantTicketId: restaurantTicketForSale!.id,
                    sentById: actor.id,
                    status: KitchenTicketStatus.NEW,
                    items: {
                      create: stationItems.map(({ item, qty }) => ({
                        restaurantTicketItemId: item.id,
                        productId: item.productId,
                        productName: item.productName,
                        qty,
                        note: item.note,
                        kitchenStation: item.kitchenStation || "HOT_KITCHEN",
                        preparationMinutes: item.preparationMinutes,
                      })),
                    },
                  },
                }),
              ),
            );

            await Promise.all(
              unsentItems.map(({ item }) =>
                tx.restaurantTicketItem.update({
                  where: { id: item.id },
                  data: { sentQty: item.qty },
                }),
              ),
            );
          }

          await tx.restaurantTicket.update({
            where: { id: restaurantTicketId },
            data: {
              posSaleId: posSale.id,
              ...(employeeSaleLines ? {
                items: {
                  update: employeeSaleLines.map((line) => ({
                    where: { ticketId_productId: { ticketId: restaurantTicketId, productId: line.productId } },
                    data: { unitPrice: roundMoney(line.unitPrice - (line.discountAmount ?? 0)), applyDiscount: false, discountPercent: 0 },
                  })),
                },
              } : {}),
              status: resolvePaidRestaurantTicketStatus(
                restaurantTicketForSale.tableId,
              ),
              sentAt:
                restaurantTicketForSale.sentAt ||
                (unsentItems.length > 0 ? new Date() : undefined),
              closedAt: new Date(),
            },
          });
        }

        const creditSale = primaryCredit
          ? await (async () => {
              if (!creditIdentity) throw toApiError(400, "MGL хэрэглэгч сонгоно уу");
              const borrowerKey = creditIdentity.normalizedBorrowerKey;
              const savedCustomer = await tx.posCreditCustomer.upsert({
                where: {
                  organizationId_normalizedBorrowerKey: {
                    organizationId: effectiveOrganizationId,
                    normalizedBorrowerKey: borrowerKey,
                  },
                },
                update: {
                  ...creditWorkDetails,
                  borrowerUserId: creditIdentity.borrowerUserId,
                  targetType: creditIdentity.targetType,
                  borrowerId: creditIdentity.borrowerId,
                  borrowerName: creditIdentity.borrowerName,
                  borrowerPhone: creditIdentity.borrowerPhone,
                  borrowerEmail: creditIdentity.borrowerEmail,
                  borrowerAddress: cleanOptionalText(
                    primaryCredit.borrowerAddress,
                  ),
                  employeeId: creditIdentity.employeeId,
                  employeeName: creditIdentity.employeeName,
                },
                create: {
                  ...creditWorkDetails,
                  organizationId: effectiveOrganizationId,
                  borrowerUserId: creditIdentity.borrowerUserId,
                  targetType: creditIdentity.targetType,
                  borrowerId: creditIdentity.borrowerId,
                  borrowerName: creditIdentity.borrowerName,
                  borrowerPhone: creditIdentity.borrowerPhone,
                  borrowerEmail: creditIdentity.borrowerEmail,
                  borrowerAddress: cleanOptionalText(
                    primaryCredit.borrowerAddress,
                  ),
                  employeeId: creditIdentity.employeeId,
                  employeeName: creditIdentity.employeeName,
                  normalizedBorrowerKey: borrowerKey,
                },
                select: { id: true },
              });

              return tx.posCreditSale.create({
                data: {
                  saleId: posSale.id,
                  voucherId: voucher?.id,
                  customerId: savedCustomer.id,
                  organizationId: effectiveOrganizationId,
                  branchId: body.branchId!,
                  registerId: registerId || undefined,
                  shiftId: resolvedShiftId,
                  cashierId: actor.id,
                  borrowerUserId: creditIdentity.borrowerUserId,
                  targetType: creditIdentity.targetType,
                  borrowerId: creditIdentity.borrowerId,
                  borrowerName: creditIdentity.borrowerName,
                  borrowerPhone: creditIdentity.borrowerPhone,
                  borrowerEmail: creditIdentity.borrowerEmail,
                  borrowerAddress: cleanOptionalText(
                    primaryCredit.borrowerAddress,
                  ),
                  employeeId: creditIdentity.employeeId,
                  employeeName: creditIdentity.employeeName,
                  principalAmount: creditPrincipal,
                  monthlyInterestRate: Number(
                    primaryCredit.monthlyInterestRate || 0.012,
                  ),
                  totalInterest: 0,
                  totalDue: creditPrincipal,
                  termMonths: creditTermMonths,
                  dueDate: creditDueDate,
                  note: voucher ? "Эрхийн бичиг" : cleanOptionalText(primaryCredit.note) || body.note || null,
                },
                select: {
                  id: true,
                  customerId: true,
                  borrowerUserId: true,
                  status: true,
                  targetType: true,
                  borrowerId: true,
                  borrowerName: true,
                  borrowerPhone: true,
                  borrowerEmail: true,
                  borrowerAddress: true,
                  employeeId: true,
                  employeeName: true,
                  principalAmount: true,
                  monthlyInterestRate: true,
                  totalInterest: true,
                  totalDue: true,
                  termMonths: true,
                  dueDate: true,
                  paidAt: true,
                  paidAmount: true,
                  paymentMethod: true,
                  paymentNote: true,
                },
              });
            })()
          : null;

        const fullSale = await tx.posSale.findUniqueOrThrow({
          where: { id: posSale.id },
          select: {
            id: true,
            receiptNo: true,
            paymentMethod: true,
            createdAt: true,
            subtotal: true,
            taxTotal: true,
            discountTotal: true,
            grandTotal: true,
            lines: {
              select: {
                productId: true,
                productName: true,
                productBarcode: true,
                qty: true,
                unitPrice: true,
                unitCost: true,
                costTotal: true,
                taxAmount: true,
                taxType: true,
                taxRate: true,
                cityTaxRate: true,
                cityTaxAmount: true,
                classificationCode: true,
                taxProductCode: true,
                measureUnit: true,
                lineTotal: true,
              },
            },
            cashier: { select: { email: true } },
            branch: { select: { name: true } },
            organization: { select: { name: true } },
          },
        });

        let loyaltyResponse: null | {
          mode: string;
          phone: string;
          earnedPoints: number;
          redeemedPoints: number;
          balanceAfter: number | null;
          earnRate: number;
          membershipBadge: string;
        } = null;

        if (loyaltyMode !== "NONE") {
          const loyaltyUser = await resolveLoyaltyUser(tx, loyaltyPhone);
          if (!loyaltyUser) {
            throw toApiError(404, "M Point хэрэглэгч олдсонгүй");
          }

          const currentBalance = await getPointBalance(tx, loyaltyUser.id);
          const effectiveRate = getPosMPointRate(loyaltyUser);
          const membershipBadge = isMembershipActive(loyaltyUser)
            ? "MEMBER"
            : "STANDARD";
          const redeemedPoints =
            loyaltyMode === "REDEEM" ? requestedRedeemPoints : 0;
          const earningBase = Math.max(
            0,
            Number(fullSale.grandTotal) - redeemedPoints,
          );
          const earnedPoints = Math.max(
            0,
            Math.floor(earningBase * effectiveRate),
          );

          if (redeemedPoints > currentBalance) {
            throw toApiError(
              409,
              `M Point үлдэгдэл хүрэлцэхгүй байна. Боломжит: ${currentBalance}`,
            );
          }
          if (redeemedPoints > Number(fullSale.grandTotal)) {
            throw toApiError(
              400,
              "Хасуулах оноо нийт дүнгээс их байж болохгүй",
            );
          }

          let redeemSession: {
            id: string;
            userId: string;
            organizationId: string;
            branchId: string;
            customerPhone: string;
            requestedPoints: number;
            saleTotal: unknown;
            status: PosLoyaltyRedemptionStatus;
            expiresAt: Date;
          } | null = null;

          if (loyaltyMode === "REDEEM" && redeemedPoints > 0) {
            redeemSession = await selectRedeemSessionById(
              tx,
              loyaltyRedeemSessionId,
            );

            if (!redeemSession) {
              throw toApiError(404, "M Point QR session олдсонгүй");
            }
            if (
              redeemSession.status !== POS_LOYALTY_REDEMPTION_STATUS.CONFIRMED
            ) {
              throw toApiError(409, "M Point QR app-аар баталгаажаагүй байна");
            }
            if (redeemSession.expiresAt.getTime() <= Date.now()) {
              throw toApiError(409, "M Point QR хугацаа дууссан байна");
            }
            if (
              redeemSession.userId !== loyaltyUser.id ||
              redeemSession.organizationId !== effectiveOrganizationId ||
              redeemSession.branchId !== body.branchId ||
              redeemSession.customerPhone !== loyaltyPhone ||
              redeemSession.requestedPoints !== redeemedPoints ||
              !moneyMatches(
                Number(redeemSession.saleTotal),
                Number(fullSale.grandTotal),
              )
            ) {
              throw toApiError(
                409,
                "M Point QR session энэ борлуулалттай таарахгүй байна",
              );
            }
          }

          let ledgerId: string | null = null;
          let balanceAfter: number | null = null;

          if (loyaltyMode === "REDEEM" && redeemedPoints > 0) {
            balanceAfter = currentBalance - redeemedPoints;
            const spendLedger = await tx.mPointLedger.create({
              data: {
                userId: loyaltyUser.id,
                type: MPointLedgerType.SPEND,
                amount: -redeemedPoints,
                balanceAfter,
                sourceType: "POS_SALE",
                sourceId: fullSale.id,
                invoiceId: `pos:${fullSale.id}:redeem`,
                description: `POS худалдан авалтад M Point хасуулсан - ${fullSale.receiptNo}`,
              },
              select: { id: true },
            });
            ledgerId = spendLedger.id;
          }

          if (earnedPoints > 0) {
            balanceAfter = (balanceAfter ?? currentBalance) + earnedPoints;
            const earnLedger = await tx.mPointLedger.create({
              data: {
                userId: loyaltyUser.id,
                type: MPointLedgerType.EARN,
                amount: earnedPoints,
                balanceAfter,
                sourceType: "POS_SALE",
                sourceId: fullSale.id,
                invoiceId: `pos:${fullSale.id}:earn`,
                description: `POS худалдан авалтын ${Math.round(effectiveRate * 100)}% буцаан олголт - ${fullSale.receiptNo}`,
              },
              select: { id: true },
            });
            if (!ledgerId) ledgerId = earnLedger.id;
          }

          await tx.posLoyaltyTransaction.create({
            data: {
              saleId: fullSale.id,
              organizationId: effectiveOrganizationId,
              branchId: body.branchId!,
              userId: loyaltyUser.id,
              customerPhone: loyaltyPhone,
              action:
                loyaltyMode === "EARN"
                  ? MPointLedgerType.EARN
                  : MPointLedgerType.SPEND,
              baseRate: POS_MPOINT_BASE_RATE,
              effectiveRate,
              saleTotal: Number(fullSale.grandTotal),
              earnedPoints,
              redeemedPoints,
              membershipBadge,
              ledgerId: ledgerId || undefined,
              note:
                loyaltyMode === "EARN"
                  ? "POS checkout reward"
                  : "POS checkout redemption",
            },
          });

          if (redeemSession) {
            const consumedCount = await updateRedeemSessionStatus(tx, {
              id: redeemSession.id,
              status: POS_LOYALTY_REDEMPTION_STATUS.CONSUMED,
              expectedStatus: POS_LOYALTY_REDEMPTION_STATUS.CONFIRMED,
              consumedAt: new Date(),
              saleId: fullSale.id,
            });
            if (consumedCount !== 1) {
              throw toApiError(409, "M Point QR session already used");
            }
          }

          loyaltyResponse = {
            mode: loyaltyMode === "EARN" ? "EARN" : "REDEEM",
            phone: loyaltyPhone,
            earnedPoints,
            redeemedPoints,
            balanceAfter,
            earnRate: effectiveRate,
            membershipBadge,
          };
        }

        if (clubMembership && Number(fullSale.discountTotal) > 0) {
          await recordClubPosDiscount(tx, {
            saleId: fullSale.id, receiptNo: fullSale.receiptNo,
            organizationId: effectiveOrganizationId, organizationName: fullSale.organization.name,
            branchName: fullSale.branch.name, registerId,
            cashierId: actor.id, cashierName: fullSale.cashier.email,
            membership: clubMembership, percent: MGL_CLUB_POS_TIERS[clubMembership.tier].percent,
            subTotal: Number(fullSale.subtotal), discountTotal: Number(fullSale.discountTotal),
            grandTotal: Number(fullSale.grandTotal), createdAt: fullSale.createdAt.toISOString(),
          });
        }

        const saleResponse = {
          id: fullSale.id,
          receiptNo: fullSale.receiptNo,
          branchName: fullSale.branch.name,
          cashierName: fullSale.cashier.email,
          paymentMethod: fullSale.paymentMethod,
          ebarimt: null,
          paymentBreakdown: normalizedPayments.map((item) => {
            if (item.method === PaymentMethod.CARD && item.attemptId) {
              const attemptMeta = cardAttemptMap.get(String(item.attemptId));
              return {
                ...item,
                traceno: attemptMeta?.traceno ?? null,
                terminalId: attemptMeta?.terminalId ?? null,
              };
            }
            return item;
          }),
          credit: creditSale ? mapCreditSaleResponse(creditSale) : null,
          ...(voucher ? { voucher: voucher.balance } : {}),
          createdAt: fullSale.createdAt.toISOString(),
          lines: fullSale.lines.map((l) => ({
            productId: l.productId,
            name: l.productName,
            qty: Number(l.qty),
            unitPrice: Number(l.unitPrice),
            taxAmount: Number(l.taxAmount),
            taxType: l.taxType,
            taxRate: Number(l.taxRate),
            cityTaxRate: Number(l.cityTaxRate),
            cityTaxAmount: Number(l.cityTaxAmount),
            classificationCode: l.classificationCode,
            taxProductCode: l.taxProductCode,
            measureUnit: l.measureUnit,
            lineTotal: Number(l.lineTotal),
          })),
          subTotal: Number(fullSale.subtotal),
          taxTotal: Number(fullSale.taxTotal),
          discountTotal: Number(fullSale.discountTotal),
          grandTotal: Number(fullSale.grandTotal),
          clubMembership,
          regularCustomer: regularCustomer
            ? {
                id: regularCustomer.id,
                name: regularCustomer.name,
                phone: regularCustomer.phone,
                discountPercent: regularCustomer.discountPercent,
              }
            : null,
          loyalty: loyaltyResponse,
        };

        // Keep the receipt queue in the same commit as payment consumption.
        // A crash after commit must not leave a consumed QR without its fiscal job.
        for (const qr of qpayLines) {
          const current = await tx.qPayInvoice.findUnique({ where: { id: String(qr.invoiceId) } });
          if (!current) continue;
          const payload = current.webhookPayload && typeof current.webhookPayload === "object" &&
            !Array.isArray(current.webhookPayload) ? current.webhookPayload : {};
          const frozen = checkoutFromPayload(current.webhookPayload);
          const autoIssueReceipt = frozen?.autoFinalizeEligible === true && !frozen.receiptChoiceRequired;
          const completedSale = { saleId: fullSale.id, receiptNo: fullSale.receiptNo, clientSaleId,
            fiscalPending: register?.ebarimtEnabled === true && (autoIssueReceipt || Boolean(restaurantQrMenuTransaction)) };
          await tx.qPayInvoice.update({ where: { id: current.id }, data: {
            webhookPayload: { ...payload, completedSale,
              ...(recovery ? { autoFinalizedSale: completedSale } : {}) },
          } });
        }

        if (recovery) await tx.auditLog.create({ data: {
          userId: actor.id, action: AuditAction.POS_SALE_CREATED,
          meta: { event: "POS_QR_AUTOMATIC_SALE_COMPLETED", recoverySource: "QR_PAYMENT_RECONCILIATION",
            invoiceId: recovery.verifiedQrInvoiceId, clientSaleId, receiptNo, saleId: fullSale.id,
            registerId, originalShiftId: body.shiftId, organizationId: effectiveOrganizationId,
            paymentBreakdown: persistedPaymentBreakdown, grandTotal },
        } });

        await tx.posSaleIdempotency.update({
          where: {
            organizationId_clientSaleId: {
              organizationId: effectiveOrganizationId,
              clientSaleId,
            },
          },
          data: { response: saleResponse as object },
        });
        if (cardCheckout) await tx.posCardStockReservation.deleteMany({ where: { organizationId: effectiveOrganizationId, clientSaleId } });

        return {
          saleResponse,
          effectiveOrganizationId,
          grandTotal,
          loyalty: loyaltyResponse,
        };
    };
    // Keep stock, payment consumption and the receipt in one atomic commit.
    const result = restaurantQrMenuTransaction ? await recordSale(restaurantQrMenuTransaction)
      : await prisma.$transaction(recordSale, { timeout: 30_000 });

    if (!recovery) void prisma.auditLog.create({
      data: {
        userId: actor?.id || null,
        action: AuditAction.POS_SALE_CREATED,
        ip,
        meta: {
          clientSaleId,
          receiptNo,
          registerId,
          branchId: body.branchId,
          organizationId: result.effectiveOrganizationId,
          paymentBreakdown: normalizedPayments,
          grandTotal: result.grandTotal,
          packagingFee,
          loyalty: result.loyalty,
          clubMembership: clubMembership ? { ...clubMembership } : null,
        },
      },
    }).catch(() => console.warn("[pos sale] Audit recording deferred", { clientSaleId }));

    return saleResult(201, result.saleResponse);
  } catch (error) {
    const maybeKnownError = error as { code?: string };
    if (!restaurantQrMenuTransaction && maybeKnownError?.code === "P2002") {
      const clientSaleId = String(body.clientSaleId || "").trim();
      const organizationId = String(body.organizationId || "").trim() || null;
      if (clientSaleId) {
        const existingSale = await database.posSaleIdempotency.findFirst({
          where: {
            organizationId: organizationId || undefined,
            clientSaleId,
          },
          select: { response: true },
        });
        if (existingSale?.response) {
          const existingResponse = existingSale.response as Record<
            string,
            unknown
          >;
          if (existingResponse.pending === true) {
            return saleResult(409, { message: "Sale request одоо боловсруулагдаж байна" });
          }
          return saleResult(200, existingSale.response as object);
        }
      }
    }

    console.error("create pos sale error", error);

    const maybeApiError = error as Partial<ApiError>;
    if (maybeApiError?.status && maybeApiError?.message) {
      return saleResult(maybeApiError.status, { message: maybeApiError.message });
    }

    return saleResult(500, { message: "POS борлуулалт үүсгэхэд алдаа гарлаа" });
  }}

router.post("/pos/sales", async (req, res) => {
  const actor = await requirePosUser(req, res);
  if (!actor) return;
  const result = await executePosSale(req.body as CreateSaleBody, actor, req.ip);
  return res.status(result.status).json(result.body);
});

/* ─────────────────────────────────────────────────────────────────────────
 * Shift management — open / close / current
 * ─────────────────────────────────────────────────────────────────────── */

router.post("/pos/sales/:id/ebarimt", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const saleId = String(req.params.id || "").trim();
    if (!saleId) {
      return res.status(400).json({ message: "saleId шаардлагатай" });
    }

    const sale = await prisma.posSale.findUnique({
      where: { id: saleId },
      select: {
        id: true,
        organizationId: true,
        receiptNo: true,
        ebarimtPayload: true,
        grandTotal: true,
        ebarimtStatus: true,
        ebarimtBillId: true,
        ebarimtReceiptId: true,
        ebarimtQrData: true,
        ebarimtLottery: true,
        ebarimtDate: true,
        ebarimtError: true,
        ebarimtSyncedAt: true,
      },
    });
    if (!sale) {
      return res.status(404).json({ message: "POS борлуулалт олдсонгүй" });
    }

    if (
      actor.role !== "ADMIN" &&
      !(await hasOrgMembership(actor.id, sale.organizationId))
    ) {
      return res
        .status(403)
        .json({ message: "Энэ борлуулалтын eBarimt мэдээлэл засах эрхгүй" });
    }

    // A late failure or duplicate browser response must never erase a fiscal success.
    if (sale.ebarimtStatus === "SUCCESS") {
      if (fiscalIdentityConflict(req.body, sale)) {
        return res.status(409).json({ code: "FISCAL_IDENTITY_MISMATCH",
          message: "Өөр дугаартай eBarimt өмнө нь хадгалагдсан байна. Хоёр баримтыг тулгаж шалгана уу. Давхар баримт үүсгэхгүй." });
      }
      return res.json({ ebarimt: mapEbarimtReceipt(sale) });
    }

    const body = req.body as {
      status?: string;
      billId?: string | null;
      receiptId?: string | null;
      qrData?: string | null;
      lottery?: string | null;
      date?: string | null;
      error?: string | null;
      receiptType?: string | null;
      customerName?: string | null;
      customerTin?: string | null;
      customerRegNo?: string | null;
      payload?: unknown;
    };

    const cleanText = (value: unknown) => {
      const text = String(value ?? "").trim();
      return text || null;
    };
    const status =
      cleanText(body.status)?.toUpperCase() ||
      (body.error ? "FAILED" : "SUCCESS");
    if (status === "SUCCESS") {
      const amountError = fiscalAmountError(body.payload, Number(sale.grandTotal));
      if (amountError) return res.status(409).json({ code: "FISCAL_AMOUNT_MISMATCH", message: amountError });
    }
    const requestedReceiptType = cleanText(body.receiptType)?.toUpperCase();
    const receiptType =
      requestedReceiptType === "B2B" || requestedReceiptType === "B2C"
        ? requestedReceiptType
        : null;
    const previousPayload =
      sale.ebarimtPayload &&
      typeof sale.ebarimtPayload === "object" &&
      !Array.isArray(sale.ebarimtPayload)
        ? (sale.ebarimtPayload as Record<string, Prisma.JsonValue>)
        : {};
    const previousMetadata = readEbarimtMetadata(sale.ebarimtPayload);
    const requestedDate = cleanText(body.date);
    const exactPosApiDate =
      requestedDate &&
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(requestedDate)
        ? requestedDate
        : previousMetadata.posApiDate;
    const storedPayload = {
      ...previousPayload,
      ...(body.payload !== undefined ? { response: body.payload } : {}),
      ...(exactPosApiDate ? { posApiDate: exactPosApiDate } : {}),
      ...(receiptType
        ? { receiptType }
        : previousMetadata.receiptType
          ? { receiptType: previousMetadata.receiptType }
          : {}),
      ...(cleanText(body.customerName)
        ? { customerName: cleanText(body.customerName)!.slice(0, 200) }
        : {}),
      ...(cleanText(body.customerTin)
        ? { customerTin: cleanText(body.customerTin)!.slice(0, 14) }
        : {}),
      ...(cleanText(body.customerRegNo)
        ? { customerRegNo: cleanText(body.customerRegNo)!.slice(0, 7) }
        : {}),
    };

    const updated = await prisma.posSale.update({
      where: {
        id: sale.id,
        OR: [{ ebarimtStatus: null }, { ebarimtStatus: { not: "SUCCESS" } }],
      },
      data: {
        ebarimtStatus: status,
        ebarimtBillId: cleanText(body.billId),
        ebarimtReceiptId: cleanText(body.receiptId),
        ebarimtQrData: cleanText(body.qrData),
        ebarimtLottery: cleanText(body.lottery),
        ebarimtDate: parseEbarimtDate(body.date),
        ebarimtError: cleanText(body.error),
        ...(Object.keys(storedPayload).length > 0
          ? { ebarimtPayload: storedPayload as Prisma.InputJsonValue }
          : {}),
        ebarimtSyncedAt: new Date(),
      },
      select: {
        ebarimtStatus: true,
        ebarimtBillId: true,
        ebarimtReceiptId: true,
        ebarimtQrData: true,
        ebarimtLottery: true,
        ebarimtDate: true,
        ebarimtError: true,
        ebarimtPayload: true,
        ebarimtSyncedAt: true,
      },
    });

    const idempotency = await prisma.posSaleIdempotency.findUnique({
      where: { receiptNo: sale.receiptNo },
      select: { response: true },
    });
    if (idempotency?.response && typeof idempotency.response === "object") {
      await prisma.posSaleIdempotency.update({
        where: { receiptNo: sale.receiptNo },
        data: {
          response: {
            ...(idempotency.response as Record<string, unknown>),
            ebarimt: mapEbarimtReceipt(updated),
          },
        },
      });
    }

    return res.json({ ebarimt: mapEbarimtReceipt(updated) });
  } catch (error) {
    console.error("attach ebarimt receipt error", error);
    return res
      .status(500)
      .json({ message: "eBarimt мэдээлэл хадгалахад алдаа гарлаа" });
  }
});

export default router;
