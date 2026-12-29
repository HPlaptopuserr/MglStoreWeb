import crypto from "crypto";
import { readOpenPosOrganizationIds } from "../../../services/pos-activation.service";
import { isCashierOnlyMember, isKitchenOnlyMember, isKitchenRequest } from "@mgl/types";
import { type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import { Capability, prisma, PaymentMethod, PosPaymentStatus } from "@mgl/database";

import { isPosServiceEnabled, type ObservedPosService } from "../../../services/pos-service-gates";
import { observePosService, setPosServiceFailureCode } from "../../../middleware/pos-service-observation";

export const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-me";
export const runtimeEnv = String(
  process.env.APP_ENV || process.env.NODE_ENV || "development",
).toLowerCase();
export const isProdLikeEnv =
  runtimeEnv === "production" || runtimeEnv === "staging";
export const allowPosSimulation =
  process.env.POS_ALLOW_SIMULATION === "true" && runtimeEnv === "development";
export const bridgeSharedSecret = String(
  process.env.POS_BRIDGE_SHARED_SECRET || "",
).trim();
export const bridgeChargeTimeoutMs = (() => {
  const value = Number(process.env.POS_BRIDGE_CHARGE_TIMEOUT_MS || 120_000);
  return Number.isFinite(value) && value > 0 ? value : 120_000;
})();

export const pushEcrBaseUrl = (
  process.env.PUSH_ECR_BASE_URL || "https://push.easypay.mn:8443"
).replace(/\/$/, "");
export const pushEcrApiKey = process.env.PUSH_ECR_API_KEY || "";
export const pushEcrClientId = process.env.PUSH_ECR_CLIENT_ID || "";
export const pushEcrDefaultTerminalId = process.env.PUSH_ECR_TERMINAL_ID || "";

export type PushEcrPurchaseResponse = {
  succeed: boolean;
  message?: string;
  amount?: number;
  payment?: number;
  systemRef?: string;
  traceno?: string;
  approveCode?: string;
  maskedPAN?: string;
  date?: string;
  merchantId?: string;
  terminalId?: string;
  bankTid?: string;
  ezTransactionId?: string;
  transactionAt?: string;
};

export type AuthClaims = {
  userId: string;
  role?: string;
  organizationId?: string | null;
};

export type SaleLineInput = {
  productId: string;
  qty: number;
  unitPrice: number;
  priceType?: "UNIT" | "WHOLESALE" | "ORDER";
  discountAmount?: number;
  taxRate?: number;
};

export type SalePaymentLineInput = {
  cash?: unknown;
  method: string;
  amount: number;
  attemptId?: string;
  transactionId?: string;
  invoiceId?: string;
  credit?: {
    voucherCode?: string;
    borrowerUserId?: string;
    workplace?: string;
    department?: string;
    jobTitle?: string;
    targetType?: "COMPANY" | "CUSTOMER";
    borrowerId?: string;
    borrowerName?: string;
    borrowerPhone?: string;
    borrowerEmail?: string;
    borrowerAddress?: string;
    employeeId?: string;
    employeeName?: string;
    termMonths?: number;
    monthlyInterestRate?: number;
    principal?: number;
    totalInterest?: number;
    totalDue?: number;
    dueDate?: string;
    note?: string;
  };
};

export type CreateSaleBody = {
  source?: "RESTAURANT" | "SELF_SERVICE";
  shiftId?: string;
  branchId?: string;
  registerId?: string;
  organizationId?: string;
  restaurantTicketId?: string;
  clientSaleId?: string;
  paymentMethod?: string;
  paymentBreakdown?: SalePaymentLineInput[];
  loyalty?: {
    mode?: "EARN" | "REDEEM" | "NONE";
    phone?: string;
    redeemPoints?: number;
    redeemSessionId?: string;
  };
  lines?: SaleLineInput[];
  packagingFee?: number;
  clubMembershipPhone?: string;
  regularCustomerPhone?: string;
  employeePriceQuoteId?: string;
  note?: string;
};

export type ApiError = { status: number; message: string };

export type AuthUser = {
  id: string;
  role: string;
  isActive: boolean;
  deletedAt: Date | null;
  organizationId: string | null;
  orgRole: string | null;
  capabilities: Capability[];
};

export const MONEY_EPSILON = 0.01;
export const SELF_SERVICE_SHIFT_NOTE = "SYSTEM:SELF_SERVICE";

export const toApiError = (status: number, message: string): ApiError => ({
  status,
  message,
});

export const makePushEcrReferral = (attemptId: string): string =>
  attemptId.replace(/-/g, "").slice(0, 10).toUpperCase();

export const pushEcrHeaders = () => ({
  "Content-Type": "application/json",
  "x-api-key": pushEcrApiKey,
  "x-client-id": pushEcrClientId,
});

export const getBearerToken = (req: Request): string | null => {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) return null;
  return token.trim();
};

export const parseAuthClaims = (req: Request): AuthClaims | null => {
  const token = getBearerToken(req);
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (!decoded || typeof decoded !== "object") return null;
    const claims = decoded as Partial<AuthClaims>;
    if (!claims.userId || typeof claims.userId !== "string") return null;
    return {
      userId: claims.userId,
      role: typeof claims.role === "string" ? claims.role : undefined,
      organizationId:
        claims.organizationId === null ||
        typeof claims.organizationId === "string"
          ? claims.organizationId
          : undefined,
    };
  } catch {
    return null;
  }
};

export const normalizePaymentMethod = (
  value?: string,
): PaymentMethod | null => {
  if (!value) return null;
  const upper = String(value).toUpperCase();
  if (upper === "QR" || upper === "QPAY") return PaymentMethod.QPAY;
  if (upper === "CASH") return PaymentMethod.CASH;
  if (upper === "CARD") return PaymentMethod.CARD;
  if (upper === "CREDIT") return PaymentMethod.CREDIT;
  if (upper === "BANK_TRANSFER") return PaymentMethod.BANK_TRANSFER;
  return null;
};

export const normalizeRegisterName = (value?: string) =>
  String(value || "").trim();
export const roundMoney = (value: number) => Math.round(value * 100) / 100;
export const moneyMatches = (left: number, right: number) =>
  Math.abs(roundMoney(left) - roundMoney(right)) < MONEY_EPSILON;

export const signPayload = (payload: string, secret: string) =>
  crypto.createHmac("sha256", secret).update(payload).digest("hex");

export const timingSafeEqualHex = (
  provided: string,
  expected: string,
): boolean => {
  if (!provided || !expected) return false;
  if (!/^[0-9a-f]+$/i.test(provided) || !/^[0-9a-f]+$/i.test(expected))
    return false;
  const a = Buffer.from(provided, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

export const getHeaderValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export const parseBridgeResultStatus = (status?: string): PosPaymentStatus => {
  if (status === "APPROVED") return PosPaymentStatus.APPROVED;
  if (status === "DECLINED") return PosPaymentStatus.DECLINED;
  return PosPaymentStatus.FAILED;
};

export const parseQPaySuccess = (statusValue: unknown): boolean => {
  const status = String(statusValue || "")
    .trim()
    .toUpperCase();
  return ["000", "PAID", "SUCCESS", "SUCCEEDED", "COMPLETED"].includes(status);
};

export const parseOptionalDate = (value: unknown): Date | null => {
  if (value == null || value === "") return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

export const getAuthUser = async (req: Request): Promise<AuthUser | null> => {
  const claims = parseAuthClaims(req);
  if (!claims) return null;

  const user = await prisma.user.findUnique({
    where: { id: claims.userId },
    select: { id: true, role: true, isActive: true, deletedAt: true },
  });
  if (!user) return null;

  const membership = await prisma.organizationMember.findFirst({
    where: {
      userId: user.id,
      isActive: true,
      deletedAt: null,
      ...(claims.organizationId
        ? { organizationId: claims.organizationId }
        : { isPrimary: true }),
      organization: { status: "ACTIVE", deletedAt: null },
    },
    select: { organizationId: true, role: true, capabilities: true },
  });
  const fallback = !claims.organizationId && !membership
    ? await prisma.organizationMember.findFirst({
        where: {
          userId: user.id,
          isActive: true,
          deletedAt: null,
          organization: { status: "ACTIVE", deletedAt: null },
        },
        orderBy: { createdAt: "asc" },
        select: { organizationId: true, role: true, capabilities: true },
      })
    : null;
  const org = membership || fallback;

  return {
    id: user.id,
    role: user.role,
    isActive: user.isActive,
    deletedAt: user.deletedAt,
    organizationId: org?.organizationId || null,
    orgRole: org?.role || null,
    capabilities: org?.capabilities || [],
  };
};

export const canAccessPosOrganization = (
  actor: Pick<AuthUser, "role" | "organizationId">,
  organizationId: string,
) =>
  actor.role === "ADMIN" ||
  actor.role === "SUPER_ADMIN" ||
  actor.organizationId === organizationId;

export const canOperatePos = (
  actor: Pick<AuthUser, "role" | "organizationId" | "orgRole" | "capabilities">,
) =>
  actor.role === "ADMIN" ||
  actor.role === "SUPER_ADMIN" ||
  Boolean(
    actor.organizationId &&
      (actor.orgRole === "OWNER" ||
        actor.orgRole === "ADMIN" ||
        actor.capabilities.includes(Capability.POS_CASHIER)),
  );

export const requireAdminUser = async (req: Request, res: Response) => {
  const actor = await getAuthUser(req);
  if (!actor || actor.deletedAt || !actor.isActive) {
    res.status(401).json({ message: "Нэвтрэлт шаардлагатай" });
    return null;
  }
  if (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN") {
    res.status(403).json({ message: "Admin эрх шаардлагатай" });
    return null;
  }
  return actor;
};

const recordBody = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
/** Explicit recovery routes never initiate a new charge or invoice. Actual route authorization still applies. */
export function isMobilePosRecoveryPath(method: string, path: string): boolean {
  return (method === "POST" && path === "/pos/shifts/close") ||
    (method === "GET" && /^\/pos\/payments\/(card\/(status\/[^/]+|recovery)|(?:qpay|systemqr)\/status\/[^/]+)$/.test(path)) ||
    (method === "POST" && /^\/pos\/payments\/(card\/(recovery\/[^/]+\/verify|client-bridge-result(?:-v2)?)|push-ecr\/(cancel|inquiry|void)|(?:qpay|systemqr)\/cancel)$/.test(path)) ||
    (method === "POST" && /^\/pos\/sales\/[^/]+\/ebarimt$/.test(path));
}
async function verifiedPosServiceScope(req: Request, actor: AuthUser) {
  const body = recordBody(req.body);
  const registerId = typeof body.registerId === "string" ? body.registerId : typeof req.query.registerId === "string" ? req.query.registerId : null;
  const assertedOrg = typeof body.organizationId === "string" ? body.organizationId : typeof req.query.organizationId === "string" ? req.query.organizationId : null;
  let organizationId = assertedOrg || actor.organizationId;
  if (registerId) {
    const register = await prisma.posRegister.findUnique({ where: { id: registerId }, select: { id: true, organizationId: true, deletedAt: true } });
    if (!register || register.deletedAt || assertedOrg && register.organizationId !== assertedOrg) return null;
    organizationId = register.organizationId;
  }
  if (!organizationId) return null;
  if (actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN" && organizationId !== actor.organizationId) {
    const member = await prisma.organizationMember.findFirst({ where: { userId: actor.id, organizationId, isActive: true, deletedAt: null }, select: { id: true } });
    if (!member) return null;
  }
  const organization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true, deletedAt: true, status: true } });
  if (!organization || organization.deletedAt || organization.status !== "ACTIVE") return null;
  return { organizationId, registerId };
}
function observedPosService(path: string): ObservedPosService {
  if (path.includes("/shifts")) return "SHIFT";
  if (/\/(qpay|systemqr)(\/|$)/.test(path)) return "QR_PAYMENT";
  if (/\/(card|push-ecr)(\/|$)/.test(path)) return "CARD";
  if (path.includes("/ebarimt")) return "EBARIMT";
  if (path.includes("/sales")) return "SALES";
  return "POS";
}
async function isExistingPaidCheckoutRecovery(req: Request, scope: { organizationId: string; registerId: string | null } | null): Promise<boolean> {
  if (req.method !== "POST" || req.path !== "/pos/sales" || !scope?.registerId) return false;
  const lines = recordBody(req.body).paymentBreakdown;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > 10) return false;
  let paid = false;
  for (const raw of lines) {
    const line = recordBody(raw);
    const method = String(line.method ?? "").toUpperCase();
    if (method === "CASH") continue;
    if (["QPAY", "QR"].includes(method) && typeof line.invoiceId === "string") {
      const invoice = await prisma.qPayInvoice.findFirst({ where: { id: line.invoiceId, organizationId: scope.organizationId, registerId: scope.registerId, status: "PAID" }, select: { id: true } });
      if (!invoice) return false;
    } else if (method === "CARD" && (typeof line.attemptId === "string" || typeof line.transactionId === "string")) {
      const attempt = await prisma.cardPaymentAttempt.findFirst({ where: { id: String(line.attemptId || line.transactionId), organizationId: scope.organizationId, registerId: scope.registerId, status: "APPROVED" }, select: { id: true } });
      if (!attempt) return false;
    } else return false;
    paid = true;
  }
  return paid;
}

export const requirePosUser = async (req: Request, res: Response) => {
  const actor = await getAuthUser(req);
  if (!actor || actor.deletedAt || !actor.isActive) {
    res.status(401).json({ message: "Нэвтрэлт шаардлагатай" });
    return null;
  }
  if (isKitchenOnlyMember(actor) ? !isKitchenRequest(req.method, req.path) : !canOperatePos(actor)) {
    res.status(403).json({ message: "POS ашиглах эрх хүрэлцэхгүй" });
    return null;
  }
  if (isCashierOnlyMember(actor) && (
    (req.method !== "GET" && /^\/restaurant\/pos\/(menu-categories|discount-schedule)(\/|$)/.test(req.path)) ||
    (req.method === "PUT" && req.path === "/restaurant/pos/cafe-daily-stock") ||
    (req.method === "DELETE" && req.path.startsWith("/restaurant/pos/cafe-daily-stock/receipts/"))
  )) {
    res.status(403).json({ message: "Кассчин хоол, барааны мэдээлэл засах эрхгүй" });
    return null;
  }

  const serviceScope = await verifiedPosServiceScope(req, actor);
  if (serviceScope) observePosService(res, { ...serviceScope, service: observedPosService(req.path) });
  // App Control governs the mobile POS only; Vendor has its own add-on settings.
  const isMobilePos = req.originalUrl.startsWith("/api/mobile/pos/");
  const recovery = isMobilePos && (isMobilePosRecoveryPath(req.method, req.path) || await isExistingPaidCheckoutRecovery(req, serviceScope));
  if (isMobilePos && serviceScope) {
    observePosService(res, { ...serviceScope, service: "MOBILE_API" });
    if (!recovery && !(await isPosServiceEnabled(serviceScope.organizationId, "MOBILE_API"))) {
      setPosServiceFailureCode(res, "MOBILE_API_DISABLED");
      res.status(403).json({ code: "MOBILE_API_DISABLED", message: "Mobile API түр идэвхгүй байна. Өмнөх төлбөр, ээлжээ хаах боломжтой." });
      return null;
    }
  }
  if (isMobilePos && !recovery && actor.role !== "ADMIN" && actor.role !== "SUPER_ADMIN") {
    const organization = actor.organizationId
      ? await prisma.organization.findUnique({
          where: { id: actor.organizationId },
          select: { businessPosEnabled: true },
        })
      : null;
    // Closing an existing shift must remain possible after mobile access is disabled.
    const closingShift = req.method === "POST" && req.path === "/pos/shifts/close";
    if (!organization?.businessPosEnabled && !closingShift) {
      res.status(403).json({ message: "App Control дээр POS · Касс идэвхгүй байна." });
      return null;
    }
    if (!closingShift && actor.organizationId &&
        !(await readOpenPosOrganizationIds([actor.organizationId])).has(actor.organizationId)) {
      res.status(403).json({ message: "POS касс хаалттай байна. Админаас идэвхжүүлнэ үү." });
      return null;
    }
  }
  return actor;
};
