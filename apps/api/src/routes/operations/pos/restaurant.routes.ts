import { sendRestaurantQrReceiptEmail } from "../../../services/restaurant-qr-receipt-email";
import { recordPosQrProviderResponse } from "../../../services/pos-qr-provider-response";
import {
  KITCHEN_QUEUE_STATUSES,
  isRestaurantLineDiscountPercent,
  calculateRestaurantSelectedUnitDiscount,
  calculatePosLineAmounts,
  normalizeRestaurantDeliveryPhone,
  parseRestaurantQrFulfillment,
  type RestaurantQrOrderMode,
} from "@mgl/types";
import crypto from "crypto";
import { Router, type Router as ExpressRouter } from "express";
import rateLimit from "express-rate-limit";
import {
  KitchenTicketStatus,
  PosActivationStatus,
  PosQPayStatus,
  prisma,
  RestaurantOrderMode,
  RestaurantTicketStatus,
  ShiftStatus,
} from "@mgl/database";
import type { Prisma } from "@mgl/database";
import { EBARIMT_RESTAURANT_SELF_SERVICE_CLASSIFICATION_CODE } from "@mgl/types";
import { hasOrgMembership } from "../../../services/permission.service";
import { cancelQPayInvoice, createQPayInvoice } from "../../../services/qpay";
import type { QPayMerchantContext } from "../../../services/qpay.types";
import {
  getVendorMerchantConfig,
  getVendorSystemQrConfig,
} from "../../../services/vendor-merchant.service";
import {
  cancelSystemQrInvoice,
  createSystemQrInvoice,
} from "../../../services/systemqr";
import {
  canOperatePos,
  canAccessPosOrganization,
  requirePosUser,
  SELF_SERVICE_SHIFT_NOTE,
  type AuthUser,
} from "./_shared";
import {
  createRestaurantMenuCategoryCode,
  listRestaurantMenuCategories,
  normalizeRestaurantMenuCategoryName,
} from "./restaurant-menu-categories";
import {
  mapRestaurantDiscountSchedule,
  parseRestaurantDiscountTime,
  RESTAURANT_DISCOUNT_TIME_ZONE,
} from "./restaurant-discount";
import { ensureBranchDeliveryQr, lockActiveRestaurantQr, resolveRestaurantQrMenu, restaurantQrCallbackBaseUrl, restaurantQrShiftWhere, type RestaurantQrMenuKind } from "./restaurant-delivery-qr";
import { canUsePosRegisterForMode } from "./pos-register-mode";
import { executePosSale } from "./sales.routes";
import { saveEmployeePriceQuote } from "../../../services/pos-employee-pricing";
import { isSystemQrAuthenticationError, reconcilePosQrPayment } from "../../../services/pos-qpay-reconciliation";
import { isQrCancellationConfirmed } from "../../../services/pos-card-checkout";

import { isPosServiceEnabled } from "../../../services/pos-service-gates";
import { posServiceObservation, observePosService, setPosServiceFailureCode } from "../../../middleware/pos-service-observation";

const router: ExpressRouter = Router();
const qrMenuCancelLimiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Түр хүлээгээд дахин оролдоно уу." },
});

router.use(posServiceObservation);

const EDITABLE_TICKET_STATUSES: RestaurantTicketStatus[] = [
  RestaurantTicketStatus.OPEN,
  RestaurantTicketStatus.KITCHEN,
  RestaurantTicketStatus.READY,
  RestaurantTicketStatus.SERVED,
];

const OCCUPIED_TICKET_STATUSES: RestaurantTicketStatus[] = [
  ...EDITABLE_TICKET_STATUSES,
  RestaurantTicketStatus.PAID,
];

const ACTIVE_KITCHEN_TICKET_STATUSES: KitchenTicketStatus[] = [
  KitchenTicketStatus.NEW,
  KitchenTicketStatus.PREPARING,
  KitchenTicketStatus.READY,
];

const TABLE_QR_TOKEN_BYTES = 24;
const RESTAURANT_MENU_AVAILABLE_QTY = 999_999;

const DEFAULT_TABLES = [
  { code: "A1", label: "A1", zone: "Гол заал", seats: 4, sortOrder: 10 },
  { code: "A2", label: "A2", zone: "Гол заал", seats: 2, sortOrder: 20 },
  { code: "A3", label: "A3", zone: "Гол заал", seats: 6, sortOrder: 30 },
  { code: "A4", label: "A4", zone: "Цонхны тал", seats: 4, sortOrder: 40 },
  { code: "T1", label: "T1", zone: "Террас", seats: 4, sortOrder: 50 },
  { code: "VIP", label: "VIP", zone: "VIP", seats: 8, sortOrder: 60 },
];

type TicketLineInput = {
  applyDiscount?: boolean;
  discountPercent?: number;
  productId?: string;
  qty?: number;
  note?: string;
};

type NormalizedTicketLine = {
  productId: string;
  qty: number;
  note: string | null;
};

type RestaurantQrOrderPayload = {
  source: "RESTAURANT_QR_MENU";
  qrToken: string;
  menuKind: RestaurantQrMenuKind;
  tableId: string | null;
  orderMode: RestaurantQrOrderMode;
  deliveryAddress: string | null;
  deliveryPhone?: string;
  merchantScope?: "ORGANIZATION";
  branchId: string;
  organizationId: string;
  shiftId: string;
  cashierId: string;
  note: string | null;
  amount: number;
  lines: (NormalizedTicketLine & { unitPrice?: number; productName?: string; kitchenStation?: string | null; preparationMinutes?: number | null })[];
  provider?: "QPAY" | "SYSTEMQR";
  providerInvoiceId?: string;
  merchantCode?: string | null;
  qrImage?: string;
  deepLinks?: unknown;
  merchantKey?: string | null;
  lastPaymentCheck?: unknown;
  lastWebhook?: unknown;
  finalizedRestaurantTicketId?: string;
  finalizedTicketNo?: string;
  finalizedAt?: string;
};

const RESTAURANT_QR_QPAY_SOURCE = "RESTAURANT_QR_MENU";

const generateNumber = (prefix: string) => {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = `${Date.now().toString().slice(-6)}${crypto
    .randomBytes(2)
    .toString("hex")
    .toUpperCase()}`;
  return `${prefix}-${date}-${suffix}`;
};

const generateTableQrToken = () =>
  crypto.randomBytes(TABLE_QR_TOKEN_BYTES).toString("base64url");

const normalizeOrderMode = (value: unknown): RestaurantOrderMode => {
  const normalized = String(value || "")
    .trim()
    .toUpperCase();
  if (normalized === RestaurantOrderMode.TO_GO)
    return RestaurantOrderMode.TO_GO;
  if (normalized === RestaurantOrderMode.DELIVERY) {
    return RestaurantOrderMode.DELIVERY;
  }
  return RestaurantOrderMode.DINE_IN;
};

const normalizeNote = (value: unknown) => {
  const note = String(value ?? "")
    .trim()
    .slice(0, 500);
  return note || null;
};

const normalizeRestaurantTableCode = (value: unknown) =>
  String(value ?? "")
    .trim()
    .replace(/\s+/g, "-")
    .toUpperCase()
    .slice(0, 32);

const normalizeRestaurantTableText = (value: unknown, maxLength = 80) =>
  String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, maxLength);

const normalizeQrCustomerNote = (value: unknown) => {
  const note = normalizeNote(value);
  return note ? `QR: ${note}` : "QR self-order";
};

function normalizeQrOrderLines(rawLines: TicketLineInput[]) {
  const normalizedByProductId = new Map<string, NormalizedTicketLine>();

  for (const rawLine of rawLines) {
    if (!rawLine || typeof rawLine !== "object") {
      throw Object.assign(new Error("Захиалгын мөр буруу байна"), { status: 400 });
    }
    const productId = String(rawLine.productId || "").trim();
    const qty = Math.floor(Number(rawLine.qty || 0));
    const note = normalizeNote(rawLine.note);
    if (!productId || !Number.isFinite(qty) || qty <= 0) {
      throw Object.assign(
        new Error("Захиалгын item-ийн мэдээлэл буруу байна"),
        {
          status: 400,
        },
      );
    }
    const existing = normalizedByProductId.get(productId);
    normalizedByProductId.set(productId, {
      productId,
      qty: (existing?.qty || 0) + qty,
      note: note || existing?.note || null,
    });
  }

  const normalizedLines = [...normalizedByProductId.values()];
  if (normalizedLines.length === 0) {
    throw Object.assign(new Error("Захиалах хоол сонгоно уу"), {
      status: 400,
    });
  }

  return normalizedLines;
}

function readRestaurantQrOrderPayload(
  value: Prisma.JsonValue | null,
): RestaurantQrOrderPayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const payload = value as Record<string, unknown>;
  if (payload.source !== RESTAURANT_QR_QPAY_SOURCE) return null;

  const lines = Array.isArray(payload.lines)
    ? payload.lines
        .map((line) => {
          if (!line || typeof line !== "object" || Array.isArray(line)) {
            return null;
          }
          const record = line as Record<string, unknown>;
          const productId = String(record.productId || "").trim();
          const qty = Math.floor(Number(record.qty || 0));
          const note = normalizeNote(record.note);
          if (!productId || !Number.isFinite(qty) || qty <= 0) return null;
          const unitPrice = record.unitPrice;
          return { productId, qty, note,
            ...(typeof record.productName === "string" && record.productName && {
              productName: record.productName,
              kitchenStation: typeof record.kitchenStation === "string" ? record.kitchenStation : null,
              preparationMinutes: typeof record.preparationMinutes === "number" ? record.preparationMinutes : null,
            }),
            ...(typeof unitPrice === "number" && Number.isFinite(unitPrice) && unitPrice >= 0 ? { unitPrice } : {}),
          };
        })
        .filter(line => line !== null)
    : [];

  const qrToken = String(payload.qrToken || "").trim();
  const tableId = String(payload.tableId || "").trim() || null;
  const menuKind = payload.menuKind === "DELIVERY" ? "DELIVERY" : "TABLE";
  const fulfillment = parseRestaurantQrFulfillment(payload.orderMode, payload.deliveryAddress);
  // Delivery invoices issued before phone collection must still settle.
  const deliveryPhone = menuKind === "DELIVERY"
    ? normalizeRestaurantDeliveryPhone(payload.deliveryPhone)
    : null;
  const branchId = String(payload.branchId || "").trim();
  const organizationId = String(payload.organizationId || "").trim();
  const shiftId = String(payload.shiftId || "").trim();
  const cashierId = String(payload.cashierId || "").trim();

  if (
    !qrToken ||
    !fulfillment ||
    (menuKind === "TABLE" && !tableId) ||
    (menuKind === "DELIVERY" && (tableId || fulfillment.orderMode !== "DELIVERY")) ||
    !branchId ||
    !organizationId ||
    !shiftId ||
    !cashierId ||
    lines.length === 0
  ) {
    return null;
  }

  return {
    source: RESTAURANT_QR_QPAY_SOURCE,
    qrToken,
    menuKind,
    tableId,
    ...fulfillment,
    ...(deliveryPhone && { deliveryPhone }),
    branchId,
    organizationId,
    shiftId,
    cashierId,
    note: normalizeNote(payload.note),
    amount: Number(payload.amount || 0),
    lines,
    provider:
      String(payload.provider || "").toUpperCase() === "SYSTEMQR"
        ? "SYSTEMQR"
        : String(payload.provider || "").toUpperCase() === "QPAY"
          ? "QPAY"
          : undefined,
    providerInvoiceId:
      String(payload.providerInvoiceId || "").trim() || undefined,
    merchantCode: String(payload.merchantCode || "").trim() || null,
    qrImage: String(payload.qrImage || ""),
    deepLinks: payload.deepLinks,
    merchantKey: String(payload.merchantKey || "").trim() || null,
    lastPaymentCheck: payload.lastPaymentCheck,
    lastWebhook: payload.lastWebhook,
    finalizedRestaurantTicketId:
      String(payload.finalizedRestaurantTicketId || "").trim() || undefined,
    finalizedTicketNo:
      String(payload.finalizedTicketNo || "").trim() || undefined,
    finalizedAt: String(payload.finalizedAt || "").trim() || undefined,
  };
}

async function resolveRestaurantSystemQrConfig(organizationId: string | null) {
  if (!organizationId) return null;
  return getVendorSystemQrConfig(organizationId, "POS");
}

async function resolveRestaurantQPayContext(organizationId: string, allowCentralFallback: boolean) {
  const systemQrConfig = await resolveRestaurantSystemQrConfig(organizationId);

  let merchantContext: QPayMerchantContext | null = null;
  if (!systemQrConfig) {
    const orgRes = await getVendorMerchantConfig(organizationId, "POS", { allowCentralFallback });
    merchantContext = orgRes.config ?? null;
  }

  if (merchantContext && !merchantContext.bankAccounts?.length) {
    const orgRes = await getVendorMerchantConfig(organizationId, "POS", { allowCentralFallback });
    if (orgRes.config?.bankAccounts?.length) {
      merchantContext = {
        ...merchantContext,
        bankAccounts: orgRes.config.bankAccounts,
      };
    }
  }

  return { systemQrConfig, merchantContext };
}

async function ensureTableQrToken(
  tx: Prisma.TransactionClient,
  tableId: string,
) {
  const existing = await tx.restaurantTable.findUnique({
    where: { id: tableId },
    select: { qrToken: true },
  });
  if (!existing) return null;
  if (existing.qrToken) return existing.qrToken;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const updated = await tx.restaurantTable.update({
        where: { id: tableId },
        data: { qrToken: generateTableQrToken() },
        select: { qrToken: true },
      });
      return updated.qrToken;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }

  return null;
}

async function requireBranchAccess(actor: AuthUser, branchId: string) {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, deletedAt: null },
    select: { id: true, organizationId: true, name: true },
  });
  if (!branch) {
    return { error: { status: 404, message: "Салбар олдсонгүй" } } as const;
  }

  if (
    actor.role !== "ADMIN" &&
    !(await hasOrgMembership(actor.id, branch.organizationId))
  ) {
    return {
      error: {
        status: 403,
        message: "Энэ салбарын ресторан касс ашиглах эрхгүй",
      },
    } as const;
  }

  return { branch } as const;
}

async function requireRestaurantOrganizationAccess(
  actor: AuthUser,
  organizationId: string,
  requireManagement = false,
) {
  const organization = await prisma.organization.findFirst({
    where: { id: organizationId, deletedAt: null, status: "ACTIVE" },
    select: { id: true },
  });
  if (!organization) {
    return {
      error: { status: 404, message: "Байгууллага олдсонгүй" },
    } as const;
  }
  if (
    actor.role !== "ADMIN" &&
    actor.role !== "SUPER_ADMIN" &&
    !(await hasOrgMembership(actor.id, organizationId))
  ) {
    return {
      error: {
        status: 403,
        message: "Рестораны ангилал удирдах эрхгүй байна",
      },
    } as const;
  }

  if (
    requireManagement &&
    actor.role !== "ADMIN" &&
    actor.role !== "SUPER_ADMIN"
  ) {
    const managerMembership = await prisma.organizationMember.findFirst({
      where: {
        userId: actor.id,
        organizationId,
        isActive: true,
        deletedAt: null,
        role: { in: ["OWNER", "ADMIN"] },
      },
      select: { id: true },
    });
    if (!managerMembership) {
      return {
        error: {
          status: 403,
          message:
            "Зөвхөн байгууллагын эзэмшигч эсвэл админ рестораны ангилал өөрчлөх эрхтэй",
        },
      } as const;
    }
  }

  return { organization } as const;
}

async function requireRestaurantDiscountOwner(
  actor: AuthUser,
  organizationId: string,
) {
  const access = await requireRestaurantOrganizationAccess(
    actor,
    organizationId,
  );
  if ("error" in access && access.error) return access;
  if (actor.role === "ADMIN" || actor.role === "SUPER_ADMIN") return access;

  const ownerMembership = await prisma.organizationMember.findFirst({
    where: {
      userId: actor.id,
      organizationId,
      isActive: true,
      deletedAt: null,
      role: "OWNER",
    },
    select: { id: true },
  });
  if (!ownerMembership) {
    return {
      error: {
        status: 403,
        message: "Цагийн хямдралыг зөвхөн owner тохируулна",
      },
    } as const;
  }

  return access;
}

const ticketInclude = {
  table: {
    select: { id: true, code: true, label: true, zone: true, seats: true },
  },
  items: {
    orderBy: { createdAt: "asc" as const },
  },
  kitchenTickets: {
    orderBy: { sentAt: "desc" as const },
    take: 5,
    include: {
      items: { orderBy: { createdAt: "asc" as const } },
    },
  },
};

const kitchenTicketInclude = {
  restaurantTicket: {
    select: {
      id: true,
      ticketNo: true,
      orderMode: true,
      status: true,
      table: {
        select: { id: true, code: true, label: true, zone: true },
      },
    },
  },
  items: {
    orderBy: { createdAt: "asc" as const },
  },
};

type TicketWithDetails = Prisma.RestaurantTicketGetPayload<{
  include: typeof ticketInclude;
}>;

type KitchenTicketWithDetails = Prisma.KitchenTicketGetPayload<{
  include: typeof kitchenTicketInclude;
}>;

function mapTicket(ticket: TicketWithDetails) {
  const items = ticket.items.map((item) => ({
    id: item.id,
    productId: item.productId,
    name: item.productName,
    price: Number(item.unitPrice),
    qty: item.qty,
    sentQty: item.sentQty,
    applyDiscount: item.applyDiscount,
    discountPercent: item.discountPercent,
    note: item.note || "",
    kitchenStation: item.kitchenStation,
    preparationMinutes: item.preparationMinutes,
  }));

  return {
    id: ticket.id,
    ticketNo: ticket.ticketNo,
    organizationId: ticket.organizationId,
    branchId: ticket.branchId,
    shiftId: ticket.shiftId,
    tableId: ticket.tableId,
    orderMode: ticket.orderMode,
    status: ticket.status,
    guestCount: ticket.guestCount,
    note: ticket.note,
    openedAt: ticket.openedAt.toISOString(),
    sentAt: ticket.sentAt?.toISOString() ?? null,
    closedAt: ticket.closedAt?.toISOString() ?? null,
    total: items.reduce(
      (sum, item) =>
        sum +
        (item.price -
          calculateRestaurantSelectedUnitDiscount({
            unitPrice: item.price,
            discountPercent: item.discountPercent,
          })) *
          item.qty,
      0,
    ),
    unsentCount: items.reduce(
      (sum, item) => sum + Math.max(0, item.qty - item.sentQty),
      0,
    ),
    table: ticket.table,
    items,
    kitchenTickets: ticket.kitchenTickets.map((kitchenTicket) => ({
      id: kitchenTicket.id,
      kitchenTicketNo: kitchenTicket.kitchenTicketNo,
      status: kitchenTicket.status,
      sentAt: kitchenTicket.sentAt.toISOString(),
      items: kitchenTicket.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        name: item.productName,
        qty: item.qty,
        note: item.note || "",
        kitchenStation: item.kitchenStation,
        preparationMinutes: item.preparationMinutes,
      })),
    })),
  };
}

function mapTableStatus(ticket: ReturnType<typeof mapTicket> | null) {
  if (!ticket) return "FREE";
  if (ticket.status === RestaurantTicketStatus.OPEN) return "OPEN";
  if (ticket.status === RestaurantTicketStatus.READY) return "READY";
  if (ticket.status === RestaurantTicketStatus.PAID) return "PAID";
  return "KITCHEN";
}

function mapKitchenTicket(ticket: KitchenTicketWithDetails) {
  return {
    id: ticket.id,
    kitchenTicketNo: ticket.kitchenTicketNo,
    organizationId: ticket.organizationId,
    branchId: ticket.branchId,
    status: ticket.status,
    sentAt: ticket.sentAt.toISOString(),
    startedAt: ticket.startedAt?.toISOString() ?? null,
    readyAt: ticket.readyAt?.toISOString() ?? null,
    servedAt: ticket.servedAt?.toISOString() ?? null,
    restaurantTicket: {
      id: ticket.restaurantTicket.id,
      ticketNo: ticket.restaurantTicket.ticketNo,
      orderMode: ticket.restaurantTicket.orderMode,
      status: ticket.restaurantTicket.status,
      table: ticket.restaurantTicket.table,
    },
    items: ticket.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      name: item.productName,
      qty: item.qty,
      note: item.note || "",
      kitchenStation: item.kitchenStation,
      preparationMinutes: item.preparationMinutes,
    })),
  };
}

async function loadTicket(tx: Prisma.TransactionClient, ticketId: string) {
  return tx.restaurantTicket.findUnique({
    where: { id: ticketId },
    include: ticketInclude,
  });
}

async function finalizePaidRestaurantQrInvoice(
  tx: Prisma.TransactionClient,
  invoiceId: string,
) {
  await tx.$queryRaw`
    SELECT "id"
    FROM "QPayInvoice"
    WHERE "id" = ${invoiceId}
    FOR UPDATE
  `;

  const invoice = await tx.qPayInvoice.findUnique({
    where: { id: invoiceId },
  });
  if (!invoice) {
    throw Object.assign(new Error("Minu invoice олдсонгүй"), { status: 404 });
  }

  const payload = readRestaurantQrOrderPayload(invoice.webhookPayload);
  if (!payload) {
    throw Object.assign(new Error("QR захиалгын payload буруу байна"), {
      status: 400,
    });
  }

  const finalizedTicketId =
    payload.finalizedRestaurantTicketId ||
    (invoice.saleReference?.startsWith("RESTAURANT:")
      ? invoice.saleReference.slice("RESTAURANT:".length)
      : "");
  if (finalizedTicketId) {
    const existingTicket = await loadTicket(tx, finalizedTicketId);
    return existingTicket;
  }

  if (invoice.status !== PosQPayStatus.PAID) {
    return null;
  }

  if (payload.orderMode === "DINE_IN" && payload.tableId) {
    const table = await tx.restaurantTable.findUnique({
      where: { id: payload.tableId },
      select: {
        id: true,
        qrToken: true,
        isActive: true,
        organizationId: true,
        branchId: true,
        branch: { select: { deletedAt: true } },
      },
    });
    if (
      !table ||
      !table.isActive ||
      table.branch.deletedAt ||
      table.qrToken !== payload.qrToken ||
      table.organizationId !== payload.organizationId ||
      table.branchId !== payload.branchId
    ) {
      throw Object.assign(new Error("QR menu олдсонгүй"), { status: 404 });
    }

    await tx.$queryRaw`
      SELECT "id"
      FROM "RestaurantTable"
      WHERE "id" = ${table.id}
      FOR UPDATE
    `;

  }

  const shift = await tx.posShift.findFirst({
    where: {
      id: payload.shiftId,
      organizationId: payload.organizationId,
      branchId: payload.branchId,
      mode: "RESTAURANT",
      register: { is: { mode: { in: ["RESTAURANT", "SELF_SERVICE"] } } },
    },
    select: { id: true, cashierId: true, registerId: true },
  });
  if (!shift?.registerId || shift.registerId !== invoice.registerId ||
      shift.cashierId !== invoice.initiatedById || invoice.organizationId !== payload.organizationId || shift.cashierId !== payload.cashierId) {
    throw Object.assign(new Error("QR захиалгын анхны кассын ээлж таарахгүй байна."), { status: 409 });
  }

  const [cashier, membership, products] = await Promise.all([
    tx.user.findUnique({ where: { id: shift.cashierId }, select: { id: true, role: true, isActive: true, deletedAt: true } }),
    tx.organizationMember.findFirst({
      where: { userId: shift.cashierId, organizationId: payload.organizationId, isActive: true, deletedAt: null },
      select: { role: true, capabilities: true },
    }),
    tx.product.findMany({
      where: {
        id: { in: payload.lines.map(line => line.productId) },
        organizationId: payload.organizationId,
      },
      select: { id: true, name: true, price: true, kitchenStation: true, preparationMinutes: true },
    }),
  ]);
  if (!cashier?.isActive || cashier.deletedAt || !membership) {
    throw Object.assign(new Error("QR захиалгын кассчны эрхийг баталгаажуулна уу."), { status: 409 });
  }
  const actor: AuthUser = { ...cashier, organizationId: payload.organizationId,
    orgRole: membership.role, capabilities: membership.capabilities };
  if (!canOperatePos(actor)) {
    throw Object.assign(new Error("QR захиалгын кассчны эрх хүрэлцэхгүй байна."), { status: 409 });
  }

  const productsById = new Map(products.map(product => [product.id, product]));
  const items = payload.lines.map(line => {
    const product = productsById.get(line.productId);
    if (!product) throw Object.assign(new Error("Захиалгын бараа олдсонгүй."), { status: 409 });
    return {
      productId: product.id, productName: line.productName ?? product.name, qty: line.qty,
      unitPrice: line.unitPrice ?? Number(product.price), note: line.note,
      kitchenStation: line.productName ? line.kitchenStation : product.kitchenStation,
      preparationMinutes: line.productName ? line.preparationMinutes : product.preparationMinutes,
    };
  });
  const ticket = await tx.restaurantTicket.create({
    data: {
      ticketNo: generateNumber("RT"),
      organizationId: payload.organizationId,
      branchId: payload.branchId,
      shiftId: shift.id,
      tableId: payload.orderMode === "DELIVERY" ? null : payload.tableId,
      openedById: shift.cashierId,
      orderMode: payload.orderMode,
      deliveryAddress: payload.deliveryAddress,
      deliveryPhone: payload.deliveryPhone ?? null,
      note: payload.note ? `QR/Minu: ${payload.note}` : "QR/Minu self-order",
      items: { create: items },
    },
  });
  const result = await executePosSale({
    organizationId: payload.organizationId, branchId: payload.branchId, shiftId: shift.id, registerId: shift.registerId,
    restaurantTicketId: ticket.id, clientSaleId: `restaurant-qr:${invoice.id}`,
    lines: items.map(({ productId, unitPrice, qty }) => ({ productId, unitPrice, qty })),
    paymentMethod: "QPAY", paymentBreakdown: [{ method: "QPAY", amount: Number(invoice.amount), invoiceId: invoice.id }],
    note: ticket.note || undefined,
  }, actor, undefined, { verifiedQrInvoiceId: invoice.id, restaurantQrMenuTransaction: tx });
  if (result.status !== 201) {
    const message = "message" in result.body && typeof result.body.message === "string"
      ? result.body.message : "QR борлуулалт үүсгэж чадсангүй.";
    throw Object.assign(new Error(message), { status: result.status >= 400 ? result.status : 409 });
  }

  const completed = await tx.qPayInvoice.findUniqueOrThrow({ where: { id: invoice.id }, select: { webhookPayload: true } });
  const completedPayload = completed.webhookPayload;
  await tx.qPayInvoice.update({
    where: { id: invoice.id },
    data: {
      webhookPayload: {
        ...(completedPayload && typeof completedPayload === "object" && !Array.isArray(completedPayload)
          ? completedPayload : {}),
        finalizedRestaurantTicketId: ticket.id,
        finalizedTicketNo: ticket.ticketNo,
        finalizedAt: new Date().toISOString(),
      },
    },
  });
  return loadTicket(tx, ticket.id);
}

export function completeRestaurantQrMenuInvoice(invoiceId: string) {
  return prisma.$transaction(tx => finalizePaidRestaurantQrInvoice(tx, invoiceId), { timeout: 30_000 });
}

router.get("/restaurant/menu/:token", async (req, res) => {
  try {
    const qrToken = String(req.params.token || "").trim();
    if (!qrToken) {
      return res.status(404).json({ message: "QR menu олдсонгүй" });
    }

    const menu = await resolveRestaurantQrMenu(qrToken);
    if (!menu) return res.status(404).json({ message: "QR menu олдсонгүй" });

    observePosService(res, { organizationId: menu.organization.id, service: "QR_MENU" });
    if (!(await isPosServiceEnabled(menu.organization.id, "QR_MENU"))) {
      setPosServiceFailureCode(res, "QR_MENU_DISABLED");
      return res.status(503).json({ code: "QR_MENU_DISABLED", message: "QR menu түр идэвхгүй байна" });
    }

    const [products, activeShift, menuCategories] = await Promise.all([
      prisma.product.findMany({
        where: {
          organizationId: menu.organization.id,
          deletedAt: null,
          isActive: true,
        },
        select: {
          id: true,
          name: true,
          price: true,
          stock: true,
          isRestaurantMenuItem: true,
          taxType: true,
          cityTaxRate: true,
          classificationCode: true,
          taxProductCode: true,
          menuCategory: true,
          kitchenStation: true,
          preparationMinutes: true,
          images: { select: { url: true }, take: 1 },
        },
        orderBy: [{ menuCategory: "asc" }, { name: "asc" }],
      }),
      prisma.posShift.findFirst({
        where: restaurantQrShiftWhere(menu),
        select: { id: true },
        orderBy: { openedAt: "desc" },
      }),
      listRestaurantMenuCategories(menu.organization.id),
    ]);

    return res.json({
      menuKind: menu.menuKind,
      organization: menu.organization,
      branch: menu.branch,
      table: menu.table,
      orderingAvailable: Boolean(activeShift),
      categories: menuCategories,
      products: products.map((product) => ({
        id: product.id,
        name: product.name,
        imageUrl: product.images[0]?.url ?? null,
        price: Number(product.price),
        stockQty: product.isRestaurantMenuItem
          ? RESTAURANT_MENU_AVAILABLE_QTY
          : product.stock,
        taxType: product.taxType || "VAT_ABLE",
        taxRate: product.taxType === "VAT_ABLE" ? 10 : 0,
        cityTaxRate: Number(product.cityTaxRate || 0),
        classificationCode:
          product.classificationCode ||
          EBARIMT_RESTAURANT_SELF_SERVICE_CLASSIFICATION_CODE,
        taxProductCode: product.taxProductCode || null,
        menuCategory: product.menuCategory,
        kitchenStation: product.kitchenStation,
        preparationMinutes: product.preparationMinutes,
      })),
    });
  } catch (error) {
    console.error("get public restaurant menu error", error);
    return res.status(500).json({ message: "QR menu ачаалахад алдаа гарлаа" });
  }
});

router.get("/restaurant/pos/discount-schedule", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const organizationId = String(req.query.organizationId || "").trim();
    if (!organizationId) {
      return res.status(400).json({ message: "organizationId шаардлагатай" });
    }
    const access = await requireRestaurantOrganizationAccess(
      actor,
      organizationId,
    );
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    const schedule = await prisma.restaurantDiscountSchedule.findUnique({
      where: { organizationId },
    });
    return res.json(mapRestaurantDiscountSchedule(organizationId, schedule));
  } catch (error) {
    console.error("get restaurant discount schedule error", error);
    return res
      .status(500)
      .json({ message: "Цагийн хямдралын тохиргоо авахад алдаа гарлаа" });
  }
});

router.put("/restaurant/pos/discount-schedule", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const organizationId = String(req.body?.organizationId || "").trim();
    const isEnabled = req.body?.isEnabled === true;
    const percent = Number(req.body?.percent);
    const startMinute = parseRestaurantDiscountTime(req.body?.startTime);
    const endMinute = parseRestaurantDiscountTime(req.body?.endTime);
    if (!organizationId) {
      return res.status(400).json({ message: "organizationId шаардлагатай" });
    }
    if (!Number.isInteger(percent) || percent < 1 || percent > 99) {
      return res
        .status(400)
        .json({ message: "Хямдралын хувь 1-99 хооронд байна" });
    }
    if (startMinute === null || endMinute === null) {
      return res
        .status(400)
        .json({ message: "Эхлэх, дуусах цаг HH:mm форматтай байна" });
    }
    if (startMinute === endMinute) {
      return res
        .status(400)
        .json({ message: "Эхлэх, дуусах цаг ялгаатай байна" });
    }

    const access = await requireRestaurantDiscountOwner(actor, organizationId);
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    const schedule = await prisma.restaurantDiscountSchedule.upsert({
      where: { organizationId },
      create: {
        organizationId,
        isEnabled,
        percent,
        startMinute,
        endMinute,
        timeZone: RESTAURANT_DISCOUNT_TIME_ZONE,
      },
      update: {
        isEnabled,
        percent,
        startMinute,
        endMinute,
        timeZone: RESTAURANT_DISCOUNT_TIME_ZONE,
      },
    });
    return res.json(mapRestaurantDiscountSchedule(organizationId, schedule));
  } catch (error) {
    console.error("update restaurant discount schedule error", error);
    return res
      .status(500)
      .json({ message: "Цагийн хямдрал хадгалахад алдаа гарлаа" });
  }
});

router.get("/restaurant/pos/menu-categories", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const organizationId = String(req.query.organizationId || "").trim();
    if (!organizationId) {
      return res.status(400).json({ message: "organizationId шаардлагатай" });
    }
    const access = await requireRestaurantOrganizationAccess(
      actor,
      organizationId,
    );
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    return res.json(await listRestaurantMenuCategories(organizationId));
  } catch (error) {
    console.error("get restaurant menu categories error", error);
    return res
      .status(500)
      .json({ message: "Менюгийн ангилал авахад алдаа гарлаа" });
  }
});

router.post("/restaurant/pos/menu-categories", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const organizationId = String(req.body?.organizationId || "").trim();
    const name = normalizeRestaurantMenuCategoryName(req.body?.name);
    if (!organizationId || !name) {
      return res
        .status(400)
        .json({ message: "Байгууллага болон ангиллын нэр шаардлагатай" });
    }
    const access = await requireRestaurantOrganizationAccess(
      actor,
      organizationId,
      true,
    );
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    await listRestaurantMenuCategories(organizationId);
    const duplicate = await prisma.restaurantMenuCategory.findFirst({
      where: {
        organizationId,
        name: { equals: name, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (duplicate) {
      return res.status(409).json({ message: "Ийм нэртэй ангилал байна" });
    }
    const aggregate = await prisma.restaurantMenuCategory.aggregate({
      where: { organizationId },
      _max: { sortOrder: true },
    });
    const category = await prisma.restaurantMenuCategory.create({
      data: {
        organizationId,
        code: createRestaurantMenuCategoryCode(),
        name,
        sortOrder: (aggregate._max.sortOrder || 0) + 10,
      },
    });
    return res.status(201).json({ ...category, productCount: 0 });
  } catch (error) {
    console.error("create restaurant menu category error", error);
    return res
      .status(500)
      .json({ message: "Менюгийн ангилал нэмэхэд алдаа гарлаа" });
  }
});

router.patch("/restaurant/pos/menu-categories/:id", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const categoryId = String(req.params.id || "").trim();
    const name = normalizeRestaurantMenuCategoryName(req.body?.name);
    if (!categoryId || !name) {
      return res.status(400).json({ message: "Ангиллын нэр шаардлагатай" });
    }
    const current = await prisma.restaurantMenuCategory.findUnique({
      where: { id: categoryId },
    });
    if (!current) {
      return res.status(404).json({ message: "Ангилал олдсонгүй" });
    }
    const access = await requireRestaurantOrganizationAccess(
      actor,
      current.organizationId,
      true,
    );
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }
    const duplicate = await prisma.restaurantMenuCategory.findFirst({
      where: {
        organizationId: current.organizationId,
        id: { not: current.id },
        name: { equals: name, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (duplicate) {
      return res.status(409).json({ message: "Ийм нэртэй ангилал байна" });
    }

    const updated = await prisma.restaurantMenuCategory.update({
      where: { id: current.id },
      data: { name },
    });
    const productCount = await prisma.product.count({
      where: {
        organizationId: current.organizationId,
        deletedAt: null,
        isRestaurantMenuItem: true,
        menuCategory: current.code,
      },
    });
    return res.json({ ...updated, productCount });
  } catch (error) {
    console.error("update restaurant menu category error", error);
    return res
      .status(500)
      .json({ message: "Менюгийн ангилал өөрчлөхөд алдаа гарлаа" });
  }
});

router.delete("/restaurant/pos/menu-categories/:id", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const categoryId = String(req.params.id || "").trim();
    const current = await prisma.restaurantMenuCategory.findUnique({
      where: { id: categoryId },
    });
    if (!current) {
      return res.status(404).json({ message: "Ангилал олдсонгүй" });
    }
    const access = await requireRestaurantOrganizationAccess(
      actor,
      current.organizationId,
      true,
    );
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    const categoryCount = await prisma.restaurantMenuCategory.count({
      where: { organizationId: current.organizationId },
    });
    if (categoryCount <= 1) {
      return res
        .status(409)
        .json({ message: "Хамгийн багадаа нэг ангилал үлдэх ёстой" });
    }

    const detachedProducts = await prisma.$transaction(async (tx) => {
      const detached = await tx.product.updateMany({
        where: {
          organizationId: current.organizationId,
          menuCategory: current.code,
        },
        data: { menuCategory: null },
      });
      await tx.restaurantMenuCategory.delete({ where: { id: current.id } });
      return detached.count;
    });

    return res.json({ ok: true, detachedProducts });
  } catch (error) {
    console.error("delete restaurant menu category error", error);
    return res
      .status(500)
      .json({ message: "Менюгийн ангилал устгахад алдаа гарлаа" });
  }
});

router.post("/restaurant/menu/:token/qpay/invoice", async (req, res) => {
  try {
    const qrToken = String(req.params.token || "").trim();
    const rawLines = Array.isArray(req.body?.lines)
      ? (req.body.lines as TicketLineInput[])
      : Array.isArray(req.body?.items)
        ? (req.body.items as TicketLineInput[])
        : [];
    if (!qrToken) {
      return res.status(404).json({ message: "QR menu олдсонгүй" });
    }

    const normalizedLines = normalizeQrOrderLines(rawLines);

    const menu = await resolveRestaurantQrMenu(qrToken);
    if (!menu) return res.status(404).json({ message: "QR menu олдсонгүй" });
    const mode = req.body?.orderMode === undefined && menu.menuKind === "DELIVERY" ? "DELIVERY" : req.body?.orderMode;
    const fulfillment = parseRestaurantQrFulfillment(mode, req.body?.deliveryAddress);
    if (!fulfillment || (menu.menuKind === "DELIVERY" && fulfillment.orderMode !== "DELIVERY")) {
      return res.status(400).json({ message: "Хүргэлтийн төрөл болон хаягаа шалгана уу." });
    }
    const deliveryPhone = menu.menuKind === "DELIVERY"
      ? normalizeRestaurantDeliveryPhone(req.body?.deliveryPhone)
      : null;
    if (menu.menuKind === "DELIVERY" && !deliveryPhone) {
      return res.status(400).json({ message: "Холбогдох утасны дугаараа 8 оронтой оруулна уу." });
    }

    observePosService(res, { organizationId: menu.organization.id, service: "QR_MENU" });
    if (!(await isPosServiceEnabled(menu.organization.id, "QR_MENU"))) {
      setPosServiceFailureCode(res, "QR_MENU_DISABLED");
      return res.status(503).json({ code: "QR_MENU_DISABLED", message: "QR menu түр идэвхгүй байна" });
    }

    const activeShift = await prisma.posShift.findFirst({
      where: restaurantQrShiftWhere(menu),
      select: {
        id: true,
        cashierId: true,
        registerId: true,
        register: {
          select: {
            id: true,
            organizationId: true,
            isActive: true,
            activationStatus: true,
          },
        },
      },
      orderBy: [{ openedAt: "desc" }, { id: "asc" }],
    });
    if (!activeShift) {
      return res.status(409).json({
        message: "Касс нээгдээгүй байна. Зөөгчид хандаарай.",
      });
    }
    if (
      activeShift.register &&
      (!activeShift.register.isActive ||
        activeShift.register.activationStatus !== PosActivationStatus.APPROVED)
    ) {
      return res.status(403).json({
        message: "POS register идэвхгүй эсвэл батлагдаагүй байна.",
      });
    }

    const productIds = normalizedLines.map((line) => line.productId);
    const products = await prisma.product.findMany({
      where: {
        id: { in: productIds },
        organizationId: menu.organization.id,
        deletedAt: null,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        price: true,
        stock: true,
        isRestaurantMenuItem: true,
        kitchenStation: true,
        preparationMinutes: true,
      },
    });
    if (products.length !== productIds.length) {
      return res
        .status(400)
        .json({ message: "Зарим хоол идэвхгүй эсвэл менюд байхгүй байна" });
    }

    const productsById = new Map(products.map(product => [product.id, product]));
    const pricedLines = normalizedLines.map(line => {
      const product = productsById.get(line.productId)!;
      if (!product.isRestaurantMenuItem && line.qty > product.stock) {
        throw Object.assign(new Error(`"${product.name}" хоолны үлдэгдэл хүрэлцэхгүй (${product.stock})`), { status: 409 });
      }
      return { ...line, unitPrice: Number(product.price), productName: product.name, kitchenStation: product.kitchenStation, preparationMinutes: product.preparationMinutes };
    });
    const amount = pricedLines.reduce((cents, line) =>
      cents + Math.round(calculatePosLineAmounts(line).lineTotal * 100), 0) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ message: "Minu amount буруу байна" });
    }

    const { systemQrConfig, merchantContext } =
      await resolveRestaurantQPayContext(menu.organization.id, menu.menuKind === "TABLE");
    if (!merchantContext && !systemQrConfig) {
      return res.status(400).json({
        message:
          "Minu merchant тохиргоо дутуу байна. Байгууллагын тохиргоо дээр Minu Dynamic QR submerchant бүртгэнэ үү.",
      });
    }

    const callbackBaseUrl = restaurantQrCallbackBaseUrl();
    const environment = (process.env.APP_ENV || process.env.NODE_ENV || "").toLowerCase();
    if (!callbackBaseUrl && (environment === "production" || environment === "staging")) {
      return res.status(503).json({ message: "Төлбөрийн холболт түр боломжгүй байна. Ажилтанд хандана уу." });
    }

    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    const orderPayload: RestaurantQrOrderPayload = {
      source: RESTAURANT_QR_QPAY_SOURCE,
      qrToken,
      menuKind: menu.menuKind,
      tableId: menu.table?.id ?? null,
      ...fulfillment,
      ...(deliveryPhone && { deliveryPhone }),
      merchantScope: "ORGANIZATION",
      branchId: menu.branch.id,
      organizationId: menu.organization.id,
      shiftId: activeShift.id,
      cashierId: activeShift.cashierId,
      note: normalizeNote(req.body?.note),
      amount,
      lines: pricedLines,
    };
    const invoice = await prisma.$transaction(async (tx) => {
      await lockActiveRestaurantQr(tx, menu, qrToken);
      return tx.qPayInvoice.create({
        data: {
          registerId: activeShift.registerId || null,
          organizationId: menu.organization.id,
          initiatedById: activeShift.cashierId,
          amount,
          qrText: "",
          status: PosQPayStatus.PENDING,
          expiresAt,
          webhookPayload: orderPayload as unknown as Prisma.JsonObject,
        },
      });
    });

    try {
      let qpayData: Awaited<ReturnType<typeof createQPayInvoice>>;
      if (systemQrConfig) {
        const systemQrInvoiceParams = {
          merchantCode: systemQrConfig.merchantCode,
          amount,
          referenceNumber: invoice.id,
          webhook: callbackBaseUrl
            ? `${callbackBaseUrl}/api/pos/qpay/cb?invoiceId=${invoice.id}`
            : undefined,
        };
        let systemQr: Awaited<ReturnType<typeof createSystemQrInvoice>>;
        try {
          systemQr = await createSystemQrInvoice(
            systemQrInvoiceParams,
            systemQrConfig.username,
            systemQrConfig.password,
          );
        } catch (systemQrError) {
          const message =
            systemQrError instanceof Error
              ? systemQrError.message
              : String(systemQrError);
          if (
            !systemQrConfig.password ||
            !/SystemQR Login Error|username or password|credential|unauthorized|401|403/i.test(
              message,
            )
          ) {
            throw systemQrError;
          }
          systemQr = await createSystemQrInvoice(systemQrInvoiceParams);
        }

        qpayData = {
          invoice_id: systemQr.invoiceId,
          qr_text: systemQr.qrText,
          qr_image: "",
          urls: systemQr.urls,
        };
      } else {
        qpayData = await createQPayInvoice({
          orderId: invoice.id,
          orderNumber: `RQR-${invoice.id.slice(0, 8)}`,
          amount,
          description: `${menu.organization.name} - ${fulfillment.orderMode === "DELIVERY" ? "Хүргэлт" : `ширээ ${menu.table?.label}`}`,
          merchantContext: merchantContext || undefined,
          callbackConfig: {
            baseUrl: callbackBaseUrl,
            path: "/api/pos/qpay/cb",
            query: {},
          },
        });
      }

      const updated = await recordPosQrProviderResponse({
        invoiceId: invoice.id,
        qrText: qpayData.qr_text,
        metadata: {
          provider: systemQrConfig ? "SYSTEMQR" : "QPAY",
          providerInvoiceId: qpayData.invoice_id,
          merchantCode: systemQrConfig?.merchantCode || null,
          qrImage: qpayData.qr_image,
          deepLinks: qpayData.urls as unknown as Prisma.JsonArray,
          merchantKey: merchantContext?.merchantKey || null,
        },
      });

      return res.status(201).json({
        invoiceId: updated.id,
        orderMode: fulfillment.orderMode,
        providerInvoiceId: qpayData.invoice_id,
        amount: Number(updated.amount),
        qrText: updated.qrText,
        qrImage: qpayData.qr_image,
        deepLinks: qpayData.urls,
        status: updated.status,
        expiresAt: updated.expiresAt.toISOString(),
        createdAt: updated.createdAt.toISOString(),
      });
    } catch (qpayError) {
      // The provider may have created or even paid this invoice before a timeout.
      // Keep the original order and payment reference available for reconciliation.
      console.error("Restaurant QR creation requires reconciliation", { invoiceId: invoice.id });
      throw qpayError;
    }
  } catch (error) {
    const known = error as Error & { status?: number };
    if (known.status) {
      return res.status(known.status).json({ message: known.message });
    }
    console.error("create public restaurant qpay invoice error", error);
    const message =
      error instanceof Error
        ? error.message
        : "Minu invoice үүсгэхэд алдаа гарлаа";
    return res.status(500).json({ message });
  }
});

router.post("/restaurant/menu/:token/qpay/:invoiceId/cancel", qrMenuCancelLimiter, async (req, res) => {
  const qrToken = String(req.params.token || "").trim();
  const invoiceId = String(req.params.invoiceId || "").trim();
  const paidMessage = "Төлбөр баталгаажсан тул сагсыг өөрчлөх боломжгүй.";
  try {
    const invoice = invoiceId ? await prisma.qPayInvoice.findUnique({ where: { id: invoiceId } }) : null;
    const payload = readRestaurantQrOrderPayload(invoice?.webhookPayload ?? null);
    if (!invoice || !payload || payload.qrToken !== qrToken || invoice.organizationId !== payload.organizationId) {
      return res.status(404).json({ message: "Төлбөрийн хүсэлт олдсонгүй." });
    }
    if (invoice.status === PosQPayStatus.PAID || invoice.paidAt || invoice.consumedAt || invoice.saleReference) {
      return res.status(409).json({ message: paidMessage });
    }
    if (isQrCancellationConfirmed(invoice.webhookPayload)) return res.json({ cancelled: true });
    if (!payload.providerInvoiceId) {
      return res.status(409).json({ message: "QR хүсэлт бэлэн болоогүй байна. Түр хүлээгээд дахин оролдоно уу." });
    }

    const checkPayment = () => reconcilePosQrPayment({ ...invoice, register: null });
    if ((await checkPayment()).state === "PAID") return res.status(409).json({ message: paidMessage });
    try {
      if (payload.provider === "SYSTEMQR") {
        const config = await resolveRestaurantSystemQrConfig(payload.organizationId);
        const merchantCode = payload.merchantCode || config?.merchantCode;
        if (!merchantCode) throw new Error("SystemQR merchant missing");
        const params = { merchantCode, invoiceNumber: payload.providerInvoiceId };
        try {
          await cancelSystemQrInvoice(params, config?.username, config?.password);
        } catch (error) {
          if (!config?.password || !isSystemQrAuthenticationError(error)) throw error;
          await cancelSystemQrInvoice(params);
        }
      } else {
        const { config } = await getVendorMerchantConfig(payload.organizationId, "POS", { allowCentralFallback: payload.menuKind === "TABLE" });
        await cancelQPayInvoice(payload.providerInvoiceId, config ?? undefined);
      }
    } catch {
      const observed = await checkPayment().catch(() => null);
      return res.status(409).json({
        message: observed?.state === "PAID" ? paidMessage : "QR цуцлалт баталгаажаагүй байна. Төлөвийг дахин шалгана уу.",
      });
    }

    const cancelled = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "QPayInvoice" WHERE "id" = ${invoice.id} FOR UPDATE`;
      const current = await tx.qPayInvoice.findUnique({ where: { id: invoice.id } });
      const currentPayload = current?.webhookPayload;
      if (!current || current.status === PosQPayStatus.PAID || current.paidAt || current.consumedAt || current.saleReference ||
          !currentPayload || typeof currentPayload !== "object" || Array.isArray(currentPayload) ||
          currentPayload.source !== RESTAURANT_QR_QPAY_SOURCE || currentPayload.qrToken !== qrToken ||
          currentPayload.providerInvoiceId !== payload.providerInvoiceId) return false;
      if (!isQrCancellationConfirmed(currentPayload)) {
        await tx.qPayInvoice.update({ where: { id: invoice.id }, data: {
          status: PosQPayStatus.EXPIRED,
          expiresAt: new Date(),
          webhookPayload: { ...currentPayload, providerCancellationConfirmed: true,
            cancelledAt: new Date().toISOString(), cancelReason: "RESTAURANT_QR_MENU_CART_EDIT" },
        } });
      }
      return true;
    });
    if (!cancelled) return res.status(409).json({ message: "Төлбөрийн төлөв өөрчлөгдлөө. Төлөвөө шалгана уу." });
    return res.json({ cancelled: true });
  } catch {
    console.warn("[restaurant qr] Cart payment cancellation deferred", { invoiceId });
    return res.status(503).json({ message: "Төлбөр цуцлахтай холбогдож чадсангүй. Дахин оролдоно уу." });
  }
});

router.get(
  "/restaurant/menu/:token/qpay/status/:invoiceId",
  async (req, res) => {
    try {
      const qrToken = String(req.params.token || "").trim();
      const invoiceId = String(req.params.invoiceId || "").trim();
      if (!qrToken || !invoiceId) {
        return res.status(404).json({ message: "Minu invoice олдсонгүй" });
      }

      const invoice = await prisma.qPayInvoice.findUnique({
        where: { id: invoiceId },
      });
      if (!invoice) {
        return res.status(404).json({ message: "Minu invoice олдсонгүй" });
      }

      const payload = readRestaurantQrOrderPayload(invoice.webhookPayload);
      if (!payload || payload.qrToken !== qrToken || invoice.organizationId !== payload.organizationId) {
        return res.status(404).json({ message: "Minu invoice олдсонгүй" });
      }

      // Existing paid/pending invoices must remain reconcilable while new QR orders are disabled.
      if (invoice.organizationId && invoice.organizationId === payload.organizationId)
        observePosService(res, { organizationId: invoice.organizationId, registerId: invoice.registerId, service: "QR_MENU" });

      let current = invoice;
      if (invoice.status !== PosQPayStatus.PAID && !isQrCancellationConfirmed(invoice.webhookPayload)) {
        const result = await reconcilePosQrPayment({ ...invoice, register: null });
        if (result.state === "PAID") {
          current = await prisma.qPayInvoice.findUniqueOrThrow({ where: { id: invoice.id } });
        } else if (invoice.status === PosQPayStatus.PENDING && invoice.expiresAt <= new Date()) {
          await prisma.qPayInvoice.updateMany({
            where: { id: invoice.id, status: PosQPayStatus.PENDING },
            data: { status: PosQPayStatus.EXPIRED },
          });
          current = await prisma.qPayInvoice.findUniqueOrThrow({ where: { id: invoice.id } });
        }
      }

      const ticket = current.status === PosQPayStatus.PAID
        ? await completeRestaurantQrMenuInvoice(current.id).catch(() => {
            console.warn("[restaurant qr] Paid order awaits sale completion", { invoiceId: current.id });
            return null;
          })
        : null;
      const saleReference = ticket?.posSaleId ? (await prisma.qPayInvoice.findUnique({
        where: { id: current.id }, select: { saleReference: true },
      }))?.saleReference : null;
      const sale = ticket?.posSaleId && saleReference ? await prisma.posSale.findFirst({
        where: { id: ticket.posSaleId, receiptNo: saleReference, organizationId: payload.organizationId, status: "COMPLETED" },
        select: {
          receiptNo: true, ebarimtStatus: true, ebarimtQrData: true, ebarimtLottery: true,
          register: { select: { ebarimtEnabled: true } },
        },
      }) : null;
      res.setHeader("Cache-Control", "no-store");

      const currentPayload =
        readRestaurantQrOrderPayload(current.webhookPayload) || payload;
      return res.json({
        invoiceId: current.id,
        orderMode: currentPayload.orderMode,
        providerInvoiceId: currentPayload.providerInvoiceId || "",
        amount: Number(current.amount),
        qrText: current.qrText,
        qrImage: currentPayload.qrImage || "",
        deepLinks: Array.isArray(currentPayload.deepLinks)
          ? currentPayload.deepLinks
          : [],
        status: current.status,
        expiresAt: current.expiresAt.toISOString(),
        paidAt: current.paidAt?.toISOString() ?? null,
        createdAt: current.createdAt.toISOString(),
        ticket: ticket ? mapTicket(ticket) : null,
        receiptNo: sale?.receiptNo ?? null,
        ebarimtPending: Boolean(sale?.register?.ebarimtEnabled && sale.ebarimtStatus !== "SUCCESS"),
        ebarimt: sale?.ebarimtStatus === "SUCCESS" && sale.ebarimtQrData
          ? { qrData: sale.ebarimtQrData, lottery: sale.ebarimtLottery }
          : null,
        message:
          current.status === PosQPayStatus.PAID && ticket
            ? "Төлбөр амжилттай. Захиалга касс болон гал тогоо руу илгээгдлээ."
            : current.status === PosQPayStatus.PAID
              ? "Төлбөр амжилттай. Захиалгыг бүртгэж байна."
              : current.status === PosQPayStatus.EXPIRED
                ? "Minu invoice хугацаа дууссан байна."
                : "Төлбөр хүлээгдэж байна.",
      });
    } catch (error) {
      const known = error as Error & { status?: number };
      if (known.status) {
        return res.status(known.status).json({ message: known.message });
      }
      console.error("restaurant qpay status error", error);
      return res
        .status(500)
        .json({ message: "Minu статус авахад алдаа гарлаа" });
    }
  },
);

const qrReceiptEmailLimiter = rateLimit({
  windowMs: 60_000, max: 10, standardHeaders: true, legacyHeaders: false,
  message: { message: "Түр хүлээгээд дахин оролдоно уу." },
});
router.post("/restaurant/menu/:token/qpay/receipt/:invoiceId/email", qrReceiptEmailLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    await sendRestaurantQrReceiptEmail({
      token: String(req.params.token), invoiceId: String(req.params.invoiceId), email: req.body?.email,
    });
    return res.json({ message: "Баримтыг таны имэйл хаяг руу илгээлээ." });
  } catch (error) {
    const known = error as Error & { status?: number };
    if (known.status) return res.status(known.status).json({ message: known.message });
    console.error("[restaurant qr] Receipt email delivery failed", { invoiceId: req.params.invoiceId });
    return res.status(503).json({ message: "Баримт илгээхэд алдаа гарлаа. Түр хүлээгээд дахин оролдоно уу." });
  }
});

router.post("/restaurant/menu/:token/orders", async (req, res) => {
  try {
    const qrToken = String(req.params.token || "").trim();
    const rawLines = Array.isArray(req.body?.lines)
      ? (req.body.lines as TicketLineInput[])
      : Array.isArray(req.body?.items)
        ? (req.body.items as TicketLineInput[])
        : [];
    if (!qrToken) {
      return res.status(404).json({ message: "QR menu олдсонгүй" });
    }

    const normalizedByProductId = new Map<
      string,
      { productId: string; qty: number; note: string | null }
    >();
    for (const rawLine of rawLines) {
      const productId = String(rawLine.productId || "").trim();
      const qty = Math.floor(Number(rawLine.qty || 0));
      const note = normalizeNote(rawLine.note);
      if (!productId || !Number.isFinite(qty) || qty <= 0) {
        return res
          .status(400)
          .json({ message: "Захиалгын item-ийн мэдээлэл буруу байна" });
      }
      const existing = normalizedByProductId.get(productId);
      normalizedByProductId.set(productId, {
        productId,
        qty: (existing?.qty || 0) + qty,
        note: note || existing?.note || null,
      });
    }

    const normalizedLines = [...normalizedByProductId.values()];
    if (normalizedLines.length === 0) {
      return res.status(400).json({ message: "Захиалах хоол сонгоно уу" });
    }

    const result = await prisma.$transaction(
      async (tx) => {
        const table = await tx.restaurantTable.findUnique({
          where: { qrToken },
          select: {
            id: true,
            code: true,
            label: true,
            isActive: true,
            organizationId: true,
            branchId: true,
            branch: { select: { deletedAt: true } },
          },
        });
        if (!table || !table.isActive || table.branch.deletedAt) {
          throw Object.assign(new Error("QR menu олдсонгүй"), { status: 404 });
        }

        observePosService(res, { organizationId: table.organizationId, service: "QR_MENU" });
        if (!(await isPosServiceEnabled(table.organizationId, "QR_MENU", tx))) {
          setPosServiceFailureCode(res, "QR_MENU_DISABLED");
          throw Object.assign(new Error("QR menu түр идэвхгүй байна"), { status: 503 });
        }

        await tx.$queryRaw`
          SELECT "id"
          FROM "RestaurantTable"
          WHERE "id" = ${table.id}
          FOR UPDATE
        `;

        const activeShift = await tx.posShift.findFirst({
          where: {
            organizationId: table.organizationId,
            branchId: table.branchId,
            mode: "RESTAURANT",
            status: ShiftStatus.OPEN,
            register: { is: { mode: { in: ["RESTAURANT", "SELF_SERVICE"] } } },
          },
          select: { id: true, cashierId: true },
          orderBy: { openedAt: "desc" },
        });
        if (!activeShift) {
          throw Object.assign(
            new Error("Касс нээгдээгүй байна. Зөөгчид хандаарай."),
            { status: 409 },
          );
        }

        let ticket = await tx.restaurantTicket.findFirst({
          where: {
            tableId: table.id,
            status: { in: EDITABLE_TICKET_STATUSES },
          },
          orderBy: { updatedAt: "desc" },
          include: { items: true, kitchenTickets: { select: { id: true } } },
        });

        if (!ticket) {
          const paidOccupiedTicket = await tx.restaurantTicket.findFirst({
            where: {
              tableId: table.id,
              status: RestaurantTicketStatus.PAID,
            },
            orderBy: { updatedAt: "desc" },
            select: { ticketNo: true },
          });
          if (paidOccupiedTicket) {
            throw Object.assign(
              new Error(
                `Ширээ төлбөр төлсөн ticket-тэй (${paidOccupiedTicket.ticketNo}) хэвээр байна. Зөөгчид хандаарай.`,
              ),
              { status: 409 },
            );
          }
        }

        if (ticket && ticket.shiftId !== activeShift.id) {
          throw Object.assign(
            new Error(
              "Энэ ширээний ticket өөр ээлж дээр нээлттэй байна. Зөөгчид хандаарай.",
            ),
            { status: 409 },
          );
        }

        const productIds = normalizedLines.map((line) => line.productId);
        const products = await tx.product.findMany({
          where: {
            id: { in: productIds },
            organizationId: table.organizationId,
            deletedAt: null,
            isActive: true,
          },
          select: {
            id: true,
            name: true,
            price: true,
            stock: true,
            isRestaurantMenuItem: true,
            kitchenStation: true,
            preparationMinutes: true,
          },
        });
        if (products.length !== productIds.length) {
          throw Object.assign(
            new Error("Зарим хоол идэвхгүй эсвэл менюд байхгүй байна"),
            { status: 400 },
          );
        }

        const qrOrderNote = normalizeQrCustomerNote(req.body?.note);
        if (!ticket) {
          ticket = await tx.restaurantTicket.create({
            data: {
              ticketNo: generateNumber("RT"),
              organizationId: table.organizationId,
              branchId: table.branchId,
              shiftId: activeShift.id,
              tableId: table.id,
              openedById: activeShift.cashierId,
              orderMode: RestaurantOrderMode.DINE_IN,
              note: qrOrderNote,
            },
            include: { items: true, kitchenTickets: { select: { id: true } } },
          });
        } else if (normalizeNote(req.body?.note)) {
          const nextNote = [ticket.note, qrOrderNote]
            .filter(Boolean)
            .join(" | ")
            .slice(0, 500);
          await tx.restaurantTicket.update({
            where: { id: ticket.id },
            data: { note: nextNote || null },
          });
        }

        const existingByProduct = new Map(
          ticket.items.map((item) => [item.productId, item]),
        );
        const orderedKitchenItems: Array<{
          ticketItemId: string;
          productId: string;
          productName: string;
          qty: number;
          note: string | null;
          kitchenStation: string | null;
          preparationMinutes: number | null;
        }> = [];
        for (const line of normalizedLines) {
          const product = products.find((item) => item.id === line.productId)!;
          const existing = existingByProduct.get(line.productId);
          const nextQty = (existing?.qty || 0) + line.qty;
          const nextSentQty = Math.min(
            nextQty,
            (existing?.sentQty || 0) + line.qty,
          );
          if (!product.isRestaurantMenuItem && nextQty > product.stock) {
            throw Object.assign(
              new Error(
                `"${product.name}" хоолны үлдэгдэл хүрэлцэхгүй (${product.stock})`,
              ),
              { status: 409 },
            );
          }

          const savedItem = await tx.restaurantTicketItem.upsert({
            where: {
              ticketId_productId: {
                ticketId: ticket.id,
                productId: line.productId,
              },
            },
            create: {
              ticketId: ticket.id,
              productId: product.id,
              productName: product.name,
              unitPrice: product.price,
              qty: line.qty,
              sentQty: line.qty,
              note: line.note,
              kitchenStation: product.kitchenStation,
              preparationMinutes: product.preparationMinutes,
            },
            update: {
              productName: product.name,
              qty: nextQty,
              sentQty: nextSentQty,
              note: line.note || existing?.note || null,
              kitchenStation: product.kitchenStation,
              preparationMinutes: product.preparationMinutes,
            },
            select: {
              id: true,
              productId: true,
              productName: true,
              note: true,
              kitchenStation: true,
              preparationMinutes: true,
            },
          });

          orderedKitchenItems.push({
            ticketItemId: savedItem.id,
            productId: savedItem.productId,
            productName: savedItem.productName,
            qty: line.qty,
            note: savedItem.note,
            kitchenStation: savedItem.kitchenStation,
            preparationMinutes: savedItem.preparationMinutes,
          });
        }

        const itemsByStation = new Map<string, typeof orderedKitchenItems>();
        for (const kitchenItem of orderedKitchenItems) {
          const station = kitchenItem.kitchenStation || "HOT_KITCHEN";
          const stationItems = itemsByStation.get(station) || [];
          stationItems.push(kitchenItem);
          itemsByStation.set(station, stationItems);
        }

        await Promise.all(
          [...itemsByStation.values()].map((stationItems) =>
            tx.kitchenTicket.create({
              data: {
                kitchenTicketNo: generateNumber("KT"),
                organizationId: table.organizationId,
                branchId: table.branchId,
                restaurantTicketId: ticket.id,
                sentById: activeShift.cashierId,
                status: KitchenTicketStatus.NEW,
                items: {
                  create: stationItems.map((item) => ({
                    restaurantTicketItemId: item.ticketItemId,
                    productId: item.productId,
                    productName: item.productName,
                    qty: item.qty,
                    note: item.note,
                    kitchenStation: item.kitchenStation || "HOT_KITCHEN",
                    preparationMinutes: item.preparationMinutes,
                  })),
                },
              },
            }),
          ),
        );

        await tx.restaurantTicket.update({
          where: { id: ticket.id },
          data: {
            status: RestaurantTicketStatus.KITCHEN,
            sentAt: ticket.sentAt || new Date(),
          },
        });

        return loadTicket(tx, ticket.id);
      },
      { isolationLevel: "Serializable" },
    );

    if (!result) {
      return res
        .status(500)
        .json({ message: "Захиалга үүсгэхэд алдаа гарлаа" });
    }

    return res.status(201).json({
      ticket: mapTicket(result),
      message: "Захиалга касс болон гал тогоо руу амжилттай илгээгдлээ",
    });
  } catch (error) {
    const known = error as Error & { status?: number };
    if (known.status) {
      return res.status(known.status).json({ message: known.message });
    }
    console.error("create public restaurant order error", error);
    return res
      .status(500)
      .json({ message: "QR захиалга үүсгэхэд алдаа гарлаа" });
  }
});

router.get("/restaurant/pos/kitchen-branches", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const organizationId = actor.organizationId;
    if (!organizationId) {
      return res
        .status(400)
        .json({ message: "Байгууллагатай холбоогүй хэрэглэгч байна" });
    }

    const access = await requireRestaurantOrganizationAccess(actor, organizationId);
    if ("error" in access && access.error)
      return res.status(access.error.status).json({ message: access.error.message });
    observePosService(res, { organizationId: access.organization.id, service: "KITCHEN_DISPLAY" });
    if (!(await isPosServiceEnabled(access.organization.id, "KITCHEN_DISPLAY"))) {
      setPosServiceFailureCode(res, "KITCHEN_DISPLAY_DISABLED");
      return res.status(503).json({ code: "KITCHEN_DISPLAY_DISABLED", message: "Гал тогооны дэлгэц түр идэвхгүй байна" });
    }

    const branches = await prisma.branch.findMany({
      where: {
        organizationId,
        deletedAt: null,
      },
      orderBy: [{ createdAt: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
      },
    });

    return res.json(branches);
  } catch (error) {
    console.error("get restaurant kitchen branches error", error);
    return res
      .status(500)
      .json({ message: "Гал тогооны салбарын жагсаалт авахад алдаа гарлаа" });
  }
});

router.get("/restaurant/pos/kitchen-tickets", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const branchId = String(req.query.branchId || "").trim();
    if (!branchId) {
      return res.status(400).json({ message: "branchId шаардлагатай" });
    }
    const access = await requireBranchAccess(actor, branchId);
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    observePosService(res, { organizationId: access.branch.organizationId, service: "KITCHEN_DISPLAY" });
    if (!(await isPosServiceEnabled(access.branch.organizationId, "KITCHEN_DISPLAY"))) {
      setPosServiceFailureCode(res, "KITCHEN_DISPLAY_DISABLED");
      return res.status(503).json({ code: "KITCHEN_DISPLAY_DISABLED", message: "Гал тогооны дэлгэц түр идэвхгүй байна" });
    }

    const tickets = await prisma.kitchenTicket.findMany({
      where: {
        branchId,
        organizationId: access.branch.organizationId,
        // Completed tickets are history; return every unfinished kitchen order.
        status: { in: [...KITCHEN_QUEUE_STATUSES] },
      },
      orderBy: [{ sentAt: "asc" }, { kitchenTicketNo: "asc" }],
      include: kitchenTicketInclude,
    });

    return res.json(tickets.map(mapKitchenTicket));
  } catch (error) {
    console.error("get kitchen tickets error", error);
    return res
      .status(500)
      .json({ message: "Гал тогооны захиалга авахад алдаа гарлаа" });
  }
});

router.patch("/restaurant/pos/kitchen-tickets/:id/status", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const kitchenTicketId = String(req.params.id || "").trim();
    const branchId = String(req.body?.branchId || "").trim();
    const nextStatus = String(req.body?.status || "")
      .trim()
      .toUpperCase() as KitchenTicketStatus;

    if (!kitchenTicketId || !branchId) {
      return res
        .status(400)
        .json({ message: "branchId болон kitchenTicketId шаардлагатай" });
    }
    const allowedNextStatuses: KitchenTicketStatus[] = [
      KitchenTicketStatus.PREPARING,
      KitchenTicketStatus.READY,
      KitchenTicketStatus.SERVED,
    ];
    if (!allowedNextStatuses.includes(nextStatus)) {
      return res.status(400).json({ message: "Гал тогооны төлөв буруу байна" });
    }

    const access = await requireBranchAccess(actor, branchId);
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    observePosService(res, { organizationId: access.branch.organizationId, service: "KITCHEN_DISPLAY" });
    // Do not block completion/recovery of already accepted kitchen work when display is disabled.

    const updated = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT "id"
          FROM "KitchenTicket"
          WHERE "id" = ${kitchenTicketId}
          FOR UPDATE
        `;

        const current = await tx.kitchenTicket.findFirst({
          where: {
            id: kitchenTicketId,
            branchId,
            organizationId: access.branch.organizationId,
          },
          select: {
            id: true,
            status: true,
            restaurantTicketId: true,
            startedAt: true,
            readyAt: true,
          },
        });
        if (!current) {
          throw Object.assign(new Error("Гал тогооны ticket олдсонгүй"), {
            status: 404,
          });
        }

        const expectedNext =
          current.status === KitchenTicketStatus.NEW
            ? KitchenTicketStatus.PREPARING
            : current.status === KitchenTicketStatus.PREPARING
              ? KitchenTicketStatus.READY
              : current.status === KitchenTicketStatus.READY
                ? KitchenTicketStatus.SERVED
                : null;
        const canCompleteDirectly =
          nextStatus === KitchenTicketStatus.SERVED &&
          ACTIVE_KITCHEN_TICKET_STATUSES.includes(current.status);
        if (
          current.status !== nextStatus &&
          expectedNext !== nextStatus &&
          !canCompleteDirectly
        ) {
          throw Object.assign(
            new Error(
              `Ticket-ийн төлөвийг ${current.status}-оос ${nextStatus} болгох боломжгүй`,
            ),
            { status: 409 },
          );
        }

        const now = new Date();
        await tx.kitchenTicket.update({
          where: { id: current.id },
          data: {
            status: nextStatus,
            startedAt:
              nextStatus === KitchenTicketStatus.PREPARING ||
              nextStatus === KitchenTicketStatus.SERVED
                ? current.startedAt || now
                : undefined,
            readyAt:
              nextStatus === KitchenTicketStatus.READY
                ? now
                : nextStatus === KitchenTicketStatus.SERVED
                  ? current.readyAt || now
                  : undefined,
            servedAt:
              nextStatus === KitchenTicketStatus.SERVED ? now : undefined,
          },
        });

        const siblingTickets = await tx.kitchenTicket.findMany({
          where: { restaurantTicketId: current.restaurantTicketId },
          select: { status: true },
        });
        const activeSiblings = siblingTickets.filter(
          (ticket) => ticket.status !== KitchenTicketStatus.CANCELLED,
        );
        const restaurantStatus =
          activeSiblings.length > 0 &&
          activeSiblings.every(
            (ticket) => ticket.status === KitchenTicketStatus.SERVED,
          )
            ? RestaurantTicketStatus.SERVED
            : activeSiblings.length > 0 &&
                activeSiblings.every(
                  (ticket) =>
                    ticket.status === KitchenTicketStatus.READY ||
                    ticket.status === KitchenTicketStatus.SERVED,
                )
              ? RestaurantTicketStatus.READY
              : RestaurantTicketStatus.KITCHEN;

        await tx.restaurantTicket.updateMany({
          where: {
            id: current.restaurantTicketId,
            status: { in: EDITABLE_TICKET_STATUSES },
          },
          data: { status: restaurantStatus },
        });

        return tx.kitchenTicket.findUnique({
          where: { id: current.id },
          include: kitchenTicketInclude,
        });
      },
      { isolationLevel: "Serializable" },
    );

    if (!updated) {
      return res.status(404).json({ message: "Гал тогооны ticket олдсонгүй" });
    }
    const remainingActiveTickets = await prisma.kitchenTicket.count({
      where: {
        restaurantTicketId: updated.restaurantTicket.id,
        status: { in: [...KITCHEN_QUEUE_STATUSES] },
      },
    });
    return res.json({
      ...mapKitchenTicket(updated),
      orderCompleted: remainingActiveTickets === 0,
    });
  } catch (error) {
    const known = error as Error & { status?: number };
    if (known.status) {
      return res.status(known.status).json({ message: known.message });
    }
    console.error("update kitchen ticket status error", error);
    return res
      .status(500)
      .json({ message: "Гал тогооны төлөв шинэчлэхэд алдаа гарлаа" });
  }
});

router.post("/restaurant/pos/branches/:branchId/delivery-qr", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;
    const branchId = String(req.params.branchId || "").trim();
    const access = await requireBranchAccess(actor, branchId);
    if (access.error) return res.status(access.error.status).json({ message: access.error.message });
    if (!canAccessPosOrganization(actor, access.branch.organizationId)) {
      return res.status(403).json({ message: "Энэ салбарын хүргэлтийн QR ашиглах эрхгүй." });
    }
    const qr = await ensureBranchDeliveryQr(branchId, access.branch.organizationId);
    if (!qr) return res.status(404).json({ message: "Салбар олдсонгүй." });
    res.setHeader("Cache-Control", "no-store");
    return res.json({ branchId, ...qr, menuPath: `/menu/${qr.qrToken}` });
  } catch (error) {
    console.error("issue restaurant delivery QR error", error);
    return res.status(500).json({ message: "Хүргэлтийн QR код авахад алдаа гарлаа." });
  }
});

router.get("/restaurant/pos/delivery-orders", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;
    const branchId = String(req.query.branchId || "").trim();
    if (!branchId) return res.status(400).json({ message: "Салбар сонгоно уу." });
    const access = await requireBranchAccess(actor, branchId);
    if ("error" in access && access.error) {
      return res.status(access.error.status).json({ message: access.error.message });
    }
    const organizationId = access.branch.organizationId;
    if (!canAccessPosOrganization(actor, organizationId)) {
      return res.status(403).json({ message: "Энэ салбарын хүргэлтийг харах эрхгүй." });
    }

    // Keep delivery contact details available after the kitchen finishes or the shift changes.
    const orders = await prisma.restaurantTicket.findMany({
      where: {
        organizationId,
        branchId,
        orderMode: RestaurantOrderMode.DELIVERY,
        deliveryAddress: { not: null },
        status: { in: [RestaurantTicketStatus.PAID, RestaurantTicketStatus.CLOSED] },
        OR: [
          { openedAt: { gte: new Date(Date.now() - 86_400_000) } },
          { shift: { status: ShiftStatus.OPEN } },
          { kitchenTickets: { some: { status: { in: [...KITCHEN_QUEUE_STATUSES] } } } },
        ],
      },
      select: {
        id: true, ticketNo: true, deliveryAddress: true, deliveryPhone: true, openedAt: true,
        items: { orderBy: { createdAt: "asc" }, select: { productName: true, qty: true, unitPrice: true } },
        kitchenTickets: { select: { status: true } },
        posSale: { select: { grandTotal: true } },
      },
      orderBy: [{ openedAt: "desc" }, { id: "asc" }],
    });
    res.setHeader("Cache-Control", "private, no-store");
    return res.json(orders.map((order) => ({
      id: order.id,
      ticketNo: order.ticketNo,
      openedAt: order.openedAt,
      deliveryAddress: order.deliveryAddress,
      deliveryPhone: order.deliveryPhone,
      items: order.items.map((item) => ({ name: item.productName, qty: item.qty })),
      total: order.posSale
        ? Number(order.posSale.grandTotal)
        : order.items.reduce((cents, item) => cents + Math.round(Number(item.unitPrice) * 100) * item.qty, 0) / 100,
      kitchenTickets: order.kitchenTickets,
    })));
  } catch (error) {
    console.error("get restaurant delivery orders error", error);
    return res.status(500).json({ message: "Хүргэлтийн захиалгыг ачаалж чадсангүй." });
  }
});

router.get("/restaurant/pos/tables", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const branchId = String(req.query.branchId || "").trim();
    if (!branchId) {
      return res.status(400).json({ message: "branchId шаардлагатай" });
    }
    const access = await requireBranchAccess(actor, branchId);
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    const tables = await prisma.restaurantTable.findMany({
      where: { branchId, isActive: true },
      orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
      include: {
        tickets: {
          where: {
            status: { in: OCCUPIED_TICKET_STATUSES },
            items: { some: {} },
          },
          orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
          include: ticketInclude,
        },
      },
    });

    return res.json(
      tables.map((table) => {
        const currentTickets = table.tickets.map(mapTicket);
        const currentTicket = currentTickets[0] ?? null;
        return {
          id: table.id,
          code: table.code,
          label: table.label,
          qrToken: table.qrToken,
          zone: table.zone,
          seats: table.seats,
          status: mapTableStatus(currentTicket),
          total: currentTickets.reduce((sum, ticket) => sum + ticket.total, 0),
          currentTicket,
          currentTickets,
        };
      }),
    );
  } catch (error) {
    console.error("get restaurant tables error", error);
    return res
      .status(500)
      .json({ message: "Рестораны ширээ авахад алдаа гарлаа" });
  }
});

router.post("/restaurant/pos/tables", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const branchId = String(req.body?.branchId || "").trim();
    const label = normalizeRestaurantTableText(req.body?.label, 40);
    const code = normalizeRestaurantTableCode(req.body?.code || label);
    const zone = normalizeRestaurantTableText(req.body?.zone, 60) || "Гол заал";
    const rawSeats = Math.floor(Number(req.body?.seats || 4));
    const seats = Number.isFinite(rawSeats)
      ? Math.min(99, Math.max(1, rawSeats))
      : 4;

    if (!branchId) {
      return res.status(400).json({ message: "branchId шаардлагатай" });
    }
    if (!label || !code) {
      return res
        .status(400)
        .json({ message: "Ширээний нэр эсвэл код шаардлагатай" });
    }

    const access = await requireBranchAccess(actor, branchId);
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    const table = await prisma.$transaction(
      async (tx) => {
        const existing = await tx.restaurantTable.findUnique({
          where: { branchId_code: { branchId, code } },
          select: { id: true, isActive: true },
        });
        if (existing?.isActive) {
          throw Object.assign(
            new Error(`"${code}" кодтой ширээ аль хэдийн байна`),
            { status: 409 },
          );
        }

        const lastTable = await tx.restaurantTable.findFirst({
          where: { branchId },
          orderBy: { sortOrder: "desc" },
          select: { sortOrder: true },
        });
        const sortOrder = (lastTable?.sortOrder || 0) + 10;

        if (existing) {
          return tx.restaurantTable.update({
            where: { id: existing.id },
            data: {
              organizationId: access.branch.organizationId,
              branchId,
              code,
              label,
              zone,
              seats,
              sortOrder,
              isActive: true,
              qrToken: generateTableQrToken(),
            },
          });
        }

        return tx.restaurantTable.create({
          data: {
            organizationId: access.branch.organizationId,
            branchId,
            code,
            label,
            zone,
            seats,
            sortOrder,
            qrToken: generateTableQrToken(),
          },
        });
      },
      { isolationLevel: "Serializable" },
    );

    return res.status(201).json({
      id: table.id,
      code: table.code,
      label: table.label,
      qrToken: table.qrToken,
      zone: table.zone,
      seats: table.seats,
      status: "FREE",
      total: 0,
      currentTicket: null,
    });
  } catch (error) {
    const known = error as Error & { status?: number };
    if (known.status) {
      return res.status(known.status).json({ message: known.message });
    }
    console.error("create restaurant table error", error);
    return res
      .status(500)
      .json({ message: "Рестораны ширээ нэмэхэд алдаа гарлаа" });
  }
});

router.delete("/restaurant/pos/tables/:id", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const tableId = String(req.params.id || "").trim();
    const branchId = String(req.body?.branchId || "").trim();
    if (!tableId || !branchId) {
      return res
        .status(400)
        .json({ message: "branchId болон tableId шаардлагатай" });
    }
    const access = await requireBranchAccess(actor, branchId);
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    await prisma.$transaction(
      async (tx) => {
        // Ticket and QR invoice creation lock this row too.
        // ReadCommitted sees invoices committed while waiting for the lock.
        await tx.$queryRaw`
        SELECT "id" FROM "RestaurantTable"
        WHERE "id" = ${tableId} FOR UPDATE
      `;
        const table = await tx.restaurantTable.findFirst({
          where: {
            id: tableId,
            branchId,
            organizationId: access.branch.organizationId,
            isActive: true,
          },
          select: { id: true },
        });
        if (!table) {
          throw Object.assign(new Error("Ширээ олдсонгүй"), { status: 404 });
        }
        const occupiedTicket = await tx.restaurantTicket.findFirst({
          where: { tableId, status: { in: OCCUPIED_TICKET_STATUSES } },
          select: { id: true },
        });
        if (occupiedTicket) {
          throw Object.assign(
            new Error(
              "Захиалгатай ширээг хасах боломжгүй. Эхлээд захиалгыг дуусгаж, ширээг чөлөөлнө үү.",
            ),
            { status: 409 },
          );
        }
        const pendingQrPayment = await tx.qPayInvoice.findFirst({
          where: {
            organizationId: access.branch.organizationId,
            consumedAt: null,
            AND: [
              {
                webhookPayload: {
                  path: ["source"],
                  equals: RESTAURANT_QR_QPAY_SOURCE,
                },
              },
              { webhookPayload: { path: ["tableId"], equals: tableId } },
            ],
            OR: [
              { status: PosQPayStatus.PENDING, expiresAt: { gt: new Date() } },
              { status: PosQPayStatus.PAID },
            ],
          },
          select: { id: true },
        });
        if (pendingQrPayment) {
          throw Object.assign(
            new Error(
              "Ширээний QR төлбөр хүлээгдэж байна. Төлбөрийг шийдвэрлэсний дараа хасна уу.",
            ),
            { status: 409 },
          );
        }
        // Preserve receipts and ticket history; invalidate the printed QR link.
        await tx.restaurantTable.update({
          where: { id: table.id },
          data: { isActive: false, qrToken: null },
        });
      },
      { isolationLevel: "ReadCommitted" },
    );

    return res.json({ ok: true });
  } catch (error) {
    const known = error as Error & { status?: number; code?: string };
    if (known.status) {
      return res.status(known.status).json({ message: known.message });
    }
    if (known.code === "P2034") {
      return res.status(409).json({
        message: "Ширээний мэдээлэл өөрчлөгдсөн байна. Дахин оролдоно уу.",
      });
    }
    console.error("remove restaurant table error", error);
    return res.status(500).json({ message: "Ширээ хасахад алдаа гарлаа" });
  }
});

router.post("/restaurant/pos/tables/bootstrap", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const branchId = String(req.body?.branchId || "").trim();
    if (!branchId) {
      return res.status(400).json({ message: "branchId шаардлагатай" });
    }
    const access = await requireBranchAccess(actor, branchId);
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    await prisma.$transaction(
      async (tx) => {
        // An intentionally empty floor plan must not recreate removed tables.
        const existingCount = await tx.restaurantTable.count({
          where: { branchId },
        });
        if (existingCount > 0) return;
        await tx.restaurantTable.createMany({
          data: DEFAULT_TABLES.map((table) => ({
            id: crypto.randomUUID(),
            organizationId: access.branch.organizationId,
            branchId,
            qrToken: generateTableQrToken(),
            ...table,
          })),
          skipDuplicates: true,
        });
      },
      { isolationLevel: "Serializable" },
    );

    return res.status(201).json({ ok: true });
  } catch (error) {
    console.error("bootstrap restaurant tables error", error);
    return res
      .status(500)
      .json({ message: "Рестораны ширээ үүсгэхэд алдаа гарлаа" });
  }
});

router.post("/restaurant/pos/tables/:id/qr-token", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const tableId = String(req.params.id || "").trim();
    const branchId = String(req.body?.branchId || "").trim();
    if (!tableId || !branchId) {
      return res
        .status(400)
        .json({ message: "branchId болон tableId шаардлагатай" });
    }

    const access = await requireBranchAccess(actor, branchId);
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    const result = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT "id"
          FROM "RestaurantTable"
          WHERE "id" = ${tableId}
          FOR UPDATE
        `;

        const table = await tx.restaurantTable.findFirst({
          where: {
            id: tableId,
            branchId,
            organizationId: access.branch.organizationId,
            isActive: true,
          },
          select: {
            id: true,
            code: true,
            label: true,
            qrToken: true,
          },
        });
        if (!table) {
          throw Object.assign(new Error("Ширээ олдсонгүй"), { status: 404 });
        }

        const qrToken =
          table.qrToken || (await ensureTableQrToken(tx, table.id));
        if (!qrToken) {
          throw Object.assign(new Error("QR token үүсгэхэд алдаа гарлаа"), {
            status: 500,
          });
        }

        return { ...table, qrToken };
      },
      { isolationLevel: "Serializable" },
    );

    return res.json(result);
  } catch (error) {
    const known = error as Error & { status?: number };
    if (known.status) {
      return res.status(known.status).json({ message: known.message });
    }
    console.error("ensure restaurant table qr token error", error);
    return res
      .status(500)
      .json({ message: "Ширээний QR token үүсгэхэд алдаа гарлаа" });
  }
});

router.post("/restaurant/pos/tickets", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const branchId = String(req.body?.branchId || "").trim();
    const shiftId = String(req.body?.shiftId || "").trim();
    const tableId = String(req.body?.tableId || "").trim();
    const ticketId = String(req.body?.ticketId || "").trim();
    const isSelfService =
      String(req.body?.source || "")
        .trim()
        .toUpperCase() === "SELF_SERVICE";
    const orderMode = normalizeOrderMode(req.body?.orderMode);
    const lines = Array.isArray(req.body?.lines)
      ? (req.body.lines as TicketLineInput[])
      : [];

    if (!branchId || !shiftId || (!tableId && !isSelfService)) {
      return res
        .status(400)
        .json({ message: "branchId, shiftId болон tableId шаардлагатай" });
    }
    const access = await requireBranchAccess(actor, branchId);
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    if (
      lines.some(
        (line) =>
          line.discountPercent !== undefined &&
          !isRestaurantLineDiscountPercent(line.discountPercent),
      )
    ) {
      return res
        .status(400)
        .json({ message: "Хөнгөлөлт 0, 10, 20, 30, 40 хувь байна" });
    }
    const normalizedLines = lines.map((line) => ({
      productId: String(line.productId || "").trim(),
      qty: Math.floor(Number(line.qty || 0)),
      note: normalizeNote(line.note),
      applyDiscount: (line.discountPercent ?? 0) > 0,
      discountPercent: line.discountPercent ?? 0,
    }));
    if (
      normalizedLines.some(
        (line) =>
          !line.productId || !Number.isFinite(line.qty) || line.qty <= 0,
      )
    ) {
      return res
        .status(400)
        .json({ message: "Ticket item-ийн мэдээлэл буруу" });
    }
    if (
      new Set(normalizedLines.map((line) => line.productId)).size !==
      normalizedLines.length
    ) {
      return res
        .status(400)
        .json({ message: "Ticket-д давхардсан хоол байна" });
    }

    const result = await prisma.$transaction(
      async (tx) => {
        if (ticketId) {
          await tx.$queryRaw`
            SELECT "id"
            FROM "RestaurantTicket"
            WHERE "id" = ${ticketId}
            FOR UPDATE
          `;
        }
        if (tableId) {
          await tx.$queryRaw`
            SELECT "id"
            FROM "RestaurantTable"
            WHERE "id" = ${tableId}
            FOR UPDATE
          `;
          const table = await tx.restaurantTable.findFirst({
            where: {
              id: tableId,
              branchId,
              organizationId: access.branch.organizationId,
              isActive: true,
            },
            select: { id: true },
          });
          if (!table) {
            throw Object.assign(new Error("Ширээ олдсонгүй"), { status: 404 });
          }
        }

        await tx.$queryRaw`
          SELECT "id"
          FROM "PosShift"
          WHERE "id" = ${shiftId}
          FOR UPDATE
        `;
        const activeShift = await tx.posShift.findUnique({
          where: { id: shiftId },
          select: {
            id: true,
            mode: true,
            status: true,
            organizationId: true,
            branchId: true,
            cashierId: true,
            registerId: true,
            note: true,
            register: { select: { mode: true } },
          },
        });
        if (!activeShift) {
          throw Object.assign(new Error("Кассын ээлж олдсонгүй"), {
            status: 404,
          });
        }
        if (activeShift.status !== "OPEN") {
          throw Object.assign(new Error("Кассын ээлж хаалттай байна"), {
            status: 409,
          });
        }
        if (
          activeShift.organizationId !== access.branch.organizationId ||
          activeShift.branchId !== branchId ||
          (!isSelfService && activeShift.cashierId !== actor.id)
        ) {
          throw Object.assign(
            new Error("Ticket үүсгэх ээлж кассчин эсвэл салбартай зөрүүтэй"),
            { status: 403 },
          );
        }

        let ticket = ticketId
          ? await tx.restaurantTicket.findFirst({
              where: {
                id: ticketId,
                branchId,
                organizationId: access.branch.organizationId,
                shiftId,
                openedById: actor.id,
                tableId: null,
                status: { in: EDITABLE_TICKET_STATUSES },
              },
              include: {
                items: true,
                kitchenTickets: { select: { id: true } },
              },
            })
          : tableId
            ? await tx.restaurantTicket.findFirst({
                where: {
                  tableId,
                  status: { in: EDITABLE_TICKET_STATUSES },
                },
                orderBy: { updatedAt: "desc" },
                include: {
                  items: true,
                  kitchenTickets: { select: { id: true } },
                },
              })
            : null;

        if (ticketId && !ticket) {
          throw Object.assign(new Error("Self-service ticket олдсонгүй"), {
            status: 404,
          });
        }

        if (!ticket && normalizedLines.length === 0) return null;
        if (!ticket && tableId) {
          const paidOccupiedTicket = await tx.restaurantTicket.findFirst({
            where: { tableId, status: RestaurantTicketStatus.PAID },
            orderBy: { updatedAt: "desc" },
            select: { ticketNo: true },
          });
          if (paidOccupiedTicket) {
            throw Object.assign(
              new Error(
                `Ширээ төлбөр төлсөн ticket-тэй (${paidOccupiedTicket.ticketNo}) хэвээр байна. Эхлээд ширээг чөлөөлнө үү.`,
              ),
              { status: 409 },
            );
          }
        }
        if (ticket && ticket.shiftId !== shiftId) {
          throw Object.assign(
            new Error("Энэ ширээний ticket өөр ээлж дээр нээлттэй байна"),
            { status: 409 },
          );
        }

        const employeePricing: unknown = req.body?.employeePricing;
        const productIds = normalizedLines.map((line) => line.productId);
        const products = productIds.length
          ? await tx.product.findMany({
              where: {
                id: { in: productIds },
                organizationId: access.branch.organizationId,
                deletedAt: null,
                isActive: true,
              },
              select: {
                id: true,
                name: true,
                price: true,
                costPrice: true,
                stock: true,
                isRestaurantMenuItem: true,
                isTakeawayAvailable: true,
                kitchenStation: true,
                preparationMinutes: true,
              },
            })
          : [];
        if (products.length !== productIds.length) {
          throw Object.assign(
            new Error("Зарим бүтээгдэхүүн идэвхгүй эсвэл олдсонгүй"),
            { status: 400 },
          );
        }
        if (
          isSelfService &&
          (activeShift.mode !== "SELF_SERVICE" ||
            activeShift.note !== SELF_SERVICE_SHIFT_NOTE ||
            activeShift.registerId !== null)
        ) {
          throw Object.assign(
            new Error("Self-service захиалгын дотоод ээлж буруу байна"),
            { status: 409 },
          );
        }
        if (!isSelfService && activeShift.note === SELF_SERVICE_SHIFT_NOTE) {
          throw Object.assign(
            new Error(
              "Self-service дотоод ээлжийг энгийн кассанд ашиглах боломжгүй",
            ),
            { status: 409 },
          );
        }
        if (
          !isSelfService &&
          (activeShift.mode !== "RESTAURANT" ||
            !activeShift.register ||
            !canUsePosRegisterForMode(activeShift.register.mode, "RESTAURANT"))
        ) {
          throw Object.assign(
            new Error(
              "Рестораны ticket зөвхөн RESTAURANT төрлийн кассын ээлж дээр үүснэ",
            ),
            { status: 409 },
          );
        }

        const unavailableForTakeaway =
          orderMode === RestaurantOrderMode.TO_GO
            ? products.filter((product) => !product.isTakeawayAvailable)
            : [];
        if (unavailableForTakeaway.length > 0) {
          throw Object.assign(
            new Error(
              `${unavailableForTakeaway.map((product) => product.name).join(", ")} авч явах боломжгүй бүтээгдэхүүн байна`,
            ),
            { status: 400 },
          );
        }

        if (!ticket) {
          ticket = await tx.restaurantTicket.create({
            data: {
              ticketNo: generateNumber("RT"),
              organizationId: access.branch.organizationId,
              branchId,
              shiftId,
              tableId: tableId || null,
              openedById: actor.id,
              orderMode,
              note: normalizeNote(req.body?.note),
            },
            include: { items: true, kitchenTickets: { select: { id: true } } },
          });
        }

        const existingByProduct = new Map(
          ticket.items.map((item) => [item.productId, item]),
        );
        const nextProductIds = new Set(productIds);
        for (const existing of ticket.items) {
          if (nextProductIds.has(existing.productId)) continue;
          if (existing.sentQty > 0) {
            throw Object.assign(
              new Error(
                `"${existing.productName}" гал тогоонд илгээгдсэн тул устгах боломжгүй`,
              ),
              { status: 409 },
            );
          }
          await tx.restaurantTicketItem.delete({ where: { id: existing.id } });
        }

        for (const line of normalizedLines) {
          const product = products.find((item) => item.id === line.productId)!;
          const existing = existingByProduct.get(line.productId);
          if (
            !product.isRestaurantMenuItem &&
            line.qty > product.stock &&
            (!existing || line.qty > existing.qty)
          ) {
            throw Object.assign(
              new Error(
                `"${product.name}" хоолны үлдэгдэл хүрэлцэхгүй (${product.stock})`,
              ),
              { status: 409 },
            );
          }
          if (existing && line.qty < existing.sentQty) {
            throw Object.assign(
              new Error(
                `"${existing.productName}"-ийн илгээсэн тооноос багасгах боломжгүй`,
              ),
              { status: 409 },
            );
          }

          await tx.restaurantTicketItem.upsert({
            where: {
              ticketId_productId: {
                ticketId: ticket.id,
                productId: line.productId,
              },
            },
            create: {
              ticketId: ticket.id,
              productId: product.id,
              productName: product.name,
              unitPrice: product.price,
              qty: line.qty,
              note: line.note,
              applyDiscount: line.applyDiscount,
              discountPercent: line.discountPercent,
              kitchenStation: product.kitchenStation,
              preparationMinutes: product.preparationMinutes,
            },
            update: {
              productName: product.name,
              qty: line.qty,
              note: line.note,
              applyDiscount: line.applyDiscount,
              discountPercent: line.discountPercent,
              kitchenStation: product.kitchenStation,
              preparationMinutes: product.preparationMinutes,
            },
          });
        }

        await tx.restaurantTicket.update({
          where: { id: ticket.id },
          data: { orderMode, note: normalizeNote(req.body?.note) },
        });

        if (normalizedLines.length === 0) {
          if (ticket.kitchenTickets.length === 0) {
            await tx.restaurantTicket.delete({ where: { id: ticket.id } });
          } else {
            await tx.restaurantTicket.update({
              where: { id: ticket.id },
              data: {
                status: RestaurantTicketStatus.CANCELLED,
                closedAt: new Date(),
              },
            });
          }
          return null;
        }

        const quote = employeePricing === undefined ? null : await saveEmployeePriceQuote(
          tx, access.branch.organizationId, ticket.id, employeePricing, products, normalizedLines,
        );
        const saved = await loadTicket(tx, ticket.id);
        return saved ? { ...mapTicket(saved), ...(quote ? { employeePriceQuoteId: quote.id } : {}) } : null;
      },
      { isolationLevel: "Serializable" },
    );

    return res.json(result);
  } catch (error) {
    const known = error as Error & { status?: number };
    if (known.status) {
      return res.status(known.status).json({ message: known.message });
    }
    console.error("save restaurant ticket error", error);
    return res
      .status(500)
      .json({ message: "Рестораны ticket хадгалахад алдаа гарлаа" });
  }
});

router.post("/restaurant/pos/tickets/:id/send-kitchen", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;
    const ticketId = String(req.params.id || "").trim();

    const result = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT "id"
          FROM "RestaurantTicket"
          WHERE "id" = ${ticketId}
          FOR UPDATE
        `;
        const ticket = await tx.restaurantTicket.findUnique({
          where: { id: ticketId },
          include: { items: true },
        });
        if (!ticket) {
          throw Object.assign(new Error("Ticket олдсонгүй"), { status: 404 });
        }
        if (
          actor.role !== "ADMIN" &&
          !(await hasOrgMembership(actor.id, ticket.organizationId))
        ) {
          throw Object.assign(new Error("Энэ ticket-д хандах эрхгүй"), {
            status: 403,
          });
        }
        if (!EDITABLE_TICKET_STATUSES.includes(ticket.status)) {
          throw Object.assign(new Error("Ticket аль хэдийн хаагдсан"), {
            status: 409,
          });
        }
        if (ticket.orderMode !== RestaurantOrderMode.DINE_IN) {
          throw Object.assign(
            new Error(
              "Авч явах болон хүргэлтийн захиалга төлбөр амжилттай болсны дараа автоматаар гал тогоо руу илгээгдэнэ",
            ),
            { status: 409 },
          );
        }
        const activeShift = await tx.posShift.findUnique({
          where: { id: ticket.shiftId },
          select: { status: true, cashierId: true },
        });
        if (
          !activeShift ||
          activeShift.status !== "OPEN" ||
          activeShift.cashierId !== actor.id
        ) {
          throw Object.assign(
            new Error("Ticket-ийн кассын ээлж нээлттэй биш байна"),
            { status: 409 },
          );
        }

        const unsentItems = ticket.items
          .map((item) => ({ item, qty: item.qty - item.sentQty }))
          .filter(({ qty }) => qty > 0);
        if (unsentItems.length === 0) {
          throw Object.assign(
            new Error("Гал тогоо руу илгээх шинэ хоол байхгүй"),
            { status: 409 },
          );
        }

        const itemsByStation = new Map<string, typeof unsentItems>();
        for (const unsentItem of unsentItems) {
          const station = unsentItem.item.kitchenStation || "HOT_KITCHEN";
          const stationItems = itemsByStation.get(station) || [];
          stationItems.push(unsentItem);
          itemsByStation.set(station, stationItems);
        }

        const kitchenTickets = await Promise.all(
          [...itemsByStation.values()].map((stationItems) =>
            tx.kitchenTicket.create({
              data: {
                kitchenTicketNo: generateNumber("KT"),
                organizationId: ticket.organizationId,
                branchId: ticket.branchId,
                restaurantTicketId: ticket.id,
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
              include: { items: true },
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
        await tx.restaurantTicket.update({
          where: { id: ticket.id },
          data: {
            status: RestaurantTicketStatus.KITCHEN,
            sentAt: ticket.sentAt || new Date(),
          },
        });

        return {
          ticket: await loadTicket(tx, ticket.id),
          kitchenTickets,
        };
      },
      { isolationLevel: "Serializable" },
    );

    const kitchenTickets = result.kitchenTickets.map((kitchenTicket) => ({
      id: kitchenTicket.id,
      kitchenTicketNo: kitchenTicket.kitchenTicketNo,
      status: kitchenTicket.status,
      sentAt: kitchenTicket.sentAt.toISOString(),
      items: kitchenTicket.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        name: item.productName,
        qty: item.qty,
        note: item.note || "",
        kitchenStation: item.kitchenStation,
        preparationMinutes: item.preparationMinutes,
      })),
    }));

    return res.status(201).json({
      ticket: mapTicket(result.ticket!),
      kitchenTicket: kitchenTickets[0],
      kitchenTickets,
    });
  } catch (error) {
    const known = error as Error & { status?: number };
    if (known.status) {
      return res.status(known.status).json({ message: known.message });
    }
    console.error("send kitchen ticket error", error);
    return res
      .status(500)
      .json({ message: "Гал тогоо руу ticket илгээхэд алдаа гарлаа" });
  }
});

router.post(
  "/restaurant/pos/tickets/:id/items/:itemId/cancel",
  async (req, res) => {
    try {
      const actor = await requirePosUser(req, res);
      if (!actor) return;

      const ticketId = String(req.params.id || "").trim();
      const itemId = String(req.params.itemId || "").trim();
      const branchId = String(req.body?.branchId || "").trim();
      if (!ticketId || !itemId || !branchId) {
        return res.status(400).json({
          message: "branchId, ticketId болон itemId шаардлагатай",
        });
      }

      const access = await requireBranchAccess(actor, branchId);
      if ("error" in access && access.error) {
        return res
          .status(access.error.status)
          .json({ message: access.error.message });
      }

      const result = await prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`
            SELECT "id"
            FROM "RestaurantTicket"
            WHERE "id" = ${ticketId}
            FOR UPDATE
          `;

          const ticket = await tx.restaurantTicket.findFirst({
            where: {
              id: ticketId,
              branchId,
              organizationId: access.branch.organizationId,
            },
            include: { items: true },
          });
          if (!ticket) {
            throw Object.assign(new Error("Ticket олдсонгүй"), {
              status: 404,
            });
          }
          if (!EDITABLE_TICKET_STATUSES.includes(ticket.status)) {
            throw Object.assign(new Error("Ticket аль хэдийн хаагдсан"), {
              status: 409,
            });
          }

          const activeShift = await tx.posShift.findUnique({
            where: { id: ticket.shiftId },
            select: { status: true, cashierId: true },
          });
          if (
            !activeShift ||
            activeShift.status !== ShiftStatus.OPEN ||
            activeShift.cashierId !== actor.id
          ) {
            throw Object.assign(
              new Error("Ticket-ийн кассын ээлж нээлттэй биш байна"),
              { status: 409 },
            );
          }

          const item = ticket.items.find((line) => line.id === itemId);
          if (!item) {
            throw Object.assign(new Error("Ticket item олдсонгүй"), {
              status: 404,
            });
          }

          await tx.$queryRaw`
            SELECT kti."id"
            FROM "KitchenTicketItem" kti
            INNER JOIN "KitchenTicket" kt ON kt."id" = kti."kitchenTicketId"
            WHERE kti."restaurantTicketItemId" = ${itemId}
              AND kt."restaurantTicketId" = ${ticketId}
            FOR UPDATE
          `;

          const activeKitchenItems = await tx.kitchenTicketItem.findMany({
            where: {
              restaurantTicketItemId: item.id,
              kitchenTicket: {
                restaurantTicketId: ticket.id,
                branchId: ticket.branchId,
                organizationId: ticket.organizationId,
                status: { in: ACTIVE_KITCHEN_TICKET_STATUSES },
              },
            },
            select: { id: true, qty: true, kitchenTicketId: true },
          });

          if (activeKitchenItems.length === 0) {
            if (item.qty > item.sentQty) {
              await tx.restaurantTicketItem.update({
                where: { id: item.id },
                data: { qty: item.sentQty },
              });
              return loadTicket(tx, ticket.id);
            }

            throw Object.assign(
              new Error(
                `"${item.productName}" аль хэдийн гал тогоонд дууссан тул item-level цуцлах боломжгүй. Төлбөр авах эсвэл ticket цуцалж ширээ суллана уу.`,
              ),
              { status: 409 },
            );
          }

          const affectedKitchenTicketIds = [
            ...new Set(
              activeKitchenItems.map(
                (kitchenItem) => kitchenItem.kitchenTicketId,
              ),
            ),
          ];
          const activeCancelQty = activeKitchenItems.reduce(
            (sum, kitchenItem) => sum + kitchenItem.qty,
            0,
          );

          await tx.kitchenTicketItem.deleteMany({
            where: {
              id: {
                in: activeKitchenItems.map((kitchenItem) => kitchenItem.id),
              },
            },
          });

          const emptyKitchenTicketIds: string[] = [];
          for (const kitchenTicketId of affectedKitchenTicketIds) {
            const remainingItemCount = await tx.kitchenTicketItem.count({
              where: { kitchenTicketId },
            });
            if (remainingItemCount === 0) {
              emptyKitchenTicketIds.push(kitchenTicketId);
            }
          }

          if (emptyKitchenTicketIds.length > 0) {
            await tx.kitchenTicket.updateMany({
              where: { id: { in: emptyKitchenTicketIds } },
              data: {
                status: KitchenTicketStatus.CANCELLED,
                cancelledAt: new Date(),
              },
            });
          }

          const remainingSentQty = Math.max(0, item.sentQty - activeCancelQty);
          if (remainingSentQty === 0) {
            await tx.restaurantTicketItem.delete({ where: { id: item.id } });
          } else {
            await tx.restaurantTicketItem.update({
              where: { id: item.id },
              data: {
                qty: remainingSentQty,
                sentQty: remainingSentQty,
              },
            });
          }

          const remainingItemCount = await tx.restaurantTicketItem.count({
            where: { ticketId: ticket.id },
          });
          if (remainingItemCount === 0) {
            await tx.restaurantTicket.update({
              where: { id: ticket.id },
              data: {
                status: RestaurantTicketStatus.CANCELLED,
                closedAt: new Date(),
              },
            });
            return null;
          }

          const siblingKitchenTickets = await tx.kitchenTicket.findMany({
            where: { restaurantTicketId: ticket.id },
            select: { status: true },
          });
          const activeSiblings = siblingKitchenTickets.filter(
            (sibling) => sibling.status !== KitchenTicketStatus.CANCELLED,
          );
          const restaurantStatus =
            activeSiblings.length === 0
              ? RestaurantTicketStatus.OPEN
              : activeSiblings.every(
                    (sibling) => sibling.status === KitchenTicketStatus.SERVED,
                  )
                ? RestaurantTicketStatus.SERVED
                : activeSiblings.every(
                      (sibling) =>
                        sibling.status === KitchenTicketStatus.READY ||
                        sibling.status === KitchenTicketStatus.SERVED,
                    )
                  ? RestaurantTicketStatus.READY
                  : RestaurantTicketStatus.KITCHEN;

          await tx.restaurantTicket.update({
            where: { id: ticket.id },
            data: { status: restaurantStatus },
          });

          return loadTicket(tx, ticket.id);
        },
        { isolationLevel: "Serializable" },
      );

      return res.json(result ? mapTicket(result) : null);
    } catch (error) {
      const known = error as Error & { status?: number };
      if (known.status) {
        return res.status(known.status).json({ message: known.message });
      }
      console.error("cancel restaurant ticket item error", error);
      return res
        .status(500)
        .json({ message: "Ticket item цуцлахад алдаа гарлаа" });
    }
  },
);

router.post("/restaurant/pos/tables/:id/clear", async (req, res) => {
  try {
    const actor = await requirePosUser(req, res);
    if (!actor) return;

    const tableId = String(req.params.id || "").trim();
    const branchId = String(req.body?.branchId || "").trim();
    const forceCancel = Boolean(req.body?.forceCancel);
    if (!tableId || !branchId) {
      return res
        .status(400)
        .json({ message: "branchId болон tableId шаардлагатай" });
    }

    const access = await requireBranchAccess(actor, branchId);
    if ("error" in access && access.error) {
      return res
        .status(access.error.status)
        .json({ message: access.error.message });
    }

    const table = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT "id"
          FROM "RestaurantTable"
          WHERE "id" = ${tableId}
          FOR UPDATE
        `;

        const existingTable = await tx.restaurantTable.findFirst({
          where: {
            id: tableId,
            branchId,
            organizationId: access.branch.organizationId,
            isActive: true,
          },
          select: { id: true },
        });
        if (!existingTable) {
          throw Object.assign(new Error("Ширээ олдсонгүй"), { status: 404 });
        }

        await tx.restaurantTicket.updateMany({
          where: {
            tableId,
            status: { in: EDITABLE_TICKET_STATUSES },
            items: { none: {} },
          },
          data: {
            status: RestaurantTicketStatus.CANCELLED,
            closedAt: new Date(),
          },
        });

        const unpaidCount = await tx.restaurantTicket.count({
          where: {
            tableId,
            status: { in: EDITABLE_TICKET_STATUSES },
            items: { some: {} },
          },
        });
        if (unpaidCount > 0) {
          if (!forceCancel) {
            throw Object.assign(
              new Error(
                "Төлбөр дуусаагүй ticket байгаа тул ширээ чөлөөлөх боломжгүй",
              ),
              { status: 409 },
            );
          }

          const ticketsToCancel = await tx.restaurantTicket.findMany({
            where: {
              tableId,
              status: { in: EDITABLE_TICKET_STATUSES },
              items: { some: {} },
            },
            select: { id: true },
          });
          const ticketIdsToCancel = ticketsToCancel.map((ticket) => ticket.id);
          if (ticketIdsToCancel.length > 0) {
            await tx.kitchenTicket.updateMany({
              where: {
                restaurantTicketId: { in: ticketIdsToCancel },
                status: { in: ACTIVE_KITCHEN_TICKET_STATUSES },
              },
              data: {
                status: KitchenTicketStatus.CANCELLED,
                cancelledAt: new Date(),
              },
            });
          }

          await tx.restaurantTicket.updateMany({
            where: {
              tableId,
              status: { in: EDITABLE_TICKET_STATUSES },
              items: { some: {} },
            },
            data: {
              status: RestaurantTicketStatus.CANCELLED,
              closedAt: new Date(),
            },
          });
        }

        await tx.restaurantTicket.updateMany({
          where: {
            tableId,
            status: RestaurantTicketStatus.PAID,
          },
          data: {
            status: RestaurantTicketStatus.CLOSED,
            closedAt: new Date(),
          },
        });

        return tx.restaurantTable.findUnique({
          where: { id: tableId },
          include: {
            tickets: {
              where: {
                status: { in: OCCUPIED_TICKET_STATUSES },
                items: { some: {} },
              },
              orderBy: { updatedAt: "desc" },
              take: 1,
              include: ticketInclude,
            },
          },
        });
      },
      { isolationLevel: "Serializable" },
    );

    if (!table) {
      return res.status(404).json({ message: "Ширээ олдсонгүй" });
    }

    const currentTicket = table.tickets[0] ? mapTicket(table.tickets[0]) : null;
    return res.json({
      id: table.id,
      code: table.code,
      label: table.label,
      zone: table.zone,
      seats: table.seats,
      status: mapTableStatus(currentTicket),
      total: currentTicket?.total ?? 0,
      currentTicket,
    });
  } catch (error) {
    const known = error as Error & { status?: number };
    if (known.status) {
      return res.status(known.status).json({ message: known.message });
    }
    console.error("clear restaurant table error", error);
    return res.status(500).json({ message: "Ширээ чөлөөлөхөд алдаа гарлаа" });
  }
});

export default router;
