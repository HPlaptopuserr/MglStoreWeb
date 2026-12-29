import type { CashPaymentDetails } from "./cash-payment";

// ─── Payment method ───────────────────────────────────────────────────────────

export type SalePaymentMethod = "CASH" | "CARD" | "QR" | "CREDIT";

export const SELF_SERVICE_TAKEAWAY_PACKAGING_FEE = 800;
export const SELF_SERVICE_TAKEAWAY_PACKAGING_SKU =
  "__MGL_SELF_SERVICE_TAKEAWAY_PACKAGING__";

export type TakeawayPackagingFeeLine = {
  quantity: number;
  unitFee: number;
  isSoldByPiece?: boolean;
  pieceSmallPackSize?: number;
  pieceSmallPackFee?: number;
  pieceLargePackSize?: number;
  pieceLargePackFee?: number;
};

const calculatePiecePackagingFee = (line: TakeawayPackagingFeeLine) => {
  const quantity = Math.max(0, Math.floor(Number(line.quantity) || 0));
  const smallPackSize = Math.max(
    1,
    Math.floor(Number(line.pieceSmallPackSize) || 0),
  );
  const largePackSize = Math.max(
    smallPackSize + 1,
    Math.floor(Number(line.pieceLargePackSize) || 0),
  );
  const smallPackFee = Math.max(0, Number(line.pieceSmallPackFee) || 0);
  const largePackFee = Math.max(0, Number(line.pieceLargePackFee) || 0);

  const fullLargePacks = Math.floor(quantity / largePackSize);
  const remainder = quantity % largePackSize;
  const remainderFee =
    remainder === 0
      ? 0
      : remainder <= smallPackSize
        ? smallPackFee
        : largePackFee;

  return fullLargePacks * largePackFee + remainderFee;
};

export const calculateTakeawayPackagingFee = (
  lines: readonly TakeawayPackagingFeeLine[],
) => {
  const total = lines.reduce((sum, line) => {
    if (line.isSoldByPiece) {
      return sum + calculatePiecePackagingFee(line);
    }
    return sum + Math.max(0, Number(line.quantity) || 0) * line.unitFee;
  }, 0);
  return Math.round(total * 100) / 100;
};

// ─── QPay ────────────────────────────────────────────────────────────────────

export type QPayInvoiceStatus = "PENDING" | "PAID" | "EXPIRED";

export interface QPayInvoice {
  invoiceId: string;
  amount: number;
  qrText: string;
  qrImage: string;
  status: QPayInvoiceStatus;
  expiresAt: string;
  paidAt?: string;
  createdAt: string;
}

// ─── Card / PushECR ──────────────────────────────────────────────────────────

export type CardAttemptStatus = "PENDING" | "APPROVED" | "DECLINED" | "FAILED";

export interface CardAttempt {
  bridgeRequestSignature?: string;
  bridgeUrl?: string | null;
  attemptId: string;
  amount: number;
  terminalId: string;
  status: CardAttemptStatus;
  transactionId?: string;
  message?: string;
  providerApiStatus?: string;
  providerStatus?: string;
  providerError?: string;
  providerHasRrn?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PushEcrResult {
  succeed: boolean;
  message?: string;
}

export interface SettlementResult {
  succeed: boolean;
  message?: string;
  count?: number;
  amount?: number;
}

// ─── Register config ──────────────────────────────────────────────────────────

export type PosRegisterMode = "RETAIL" | "RESTAURANT" | "SELF_SERVICE";

export interface RegisterConfig {
  id: string;
  mode: PosRegisterMode;
  name: string;
  label: string | null;
  cardEnabled: boolean;
  hasOwnCardTerminal?: boolean;
  cardFlowVersion?: 2;
  /** Explicit opt-in to Admin-managed pairing; missing means the legacy bridge. */
  bridgePairingRequired?: boolean;
  /** The register's own selection; inherited terminal metadata does not change it. */
  cardPaymentMode?: "MANUAL" | "API";
  cardProviderType: string | null;
  cardTerminalId: string | null;
  terminalBridgeUrl: string | null;
  qpayEnabled: boolean;
  effectiveQpayEnabled: boolean;
  qpayMerchantId: string | null;
  qpayTerminalId: string | null;
  ebarimtEnabled: boolean;
  ebarimtPosApiUrl: string | null;
  ebarimtMerchantTin: string | null;
  ebarimtPosNo: string | null;
  ebarimtMerchantName: string | null;
  minuAgentEnabled?: boolean;
  minuAgentUsername?: string | null;
  minuAgentBranchId?: string | null;
  minuAgentPasswordSet?: boolean;
  isActive: boolean;
  branchId: string;
  organizationId: string;
  branch: { id: string; name: string };
}

// ─── Cart ────────────────────────────────────────────────────────────────────

export type PosPriceType = "UNIT" | "WHOLESALE" | "ORDER";
export type PosMeasureUnit = "pcs" | "kg";

export const POS_PIECE_UNIT: PosMeasureUnit = "pcs";
export const POS_WEIGHT_UNIT: PosMeasureUnit = "kg";
export const POS_WEIGHT_STEP_KG = 0.001;
export const POS_WEIGHT_STOCK_SCALE = 1_000;

export const normalizePosMeasureUnit = (value: unknown): PosMeasureUnit => {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase();
  return ["kg", "кг", "kilogram", "kilograms"].includes(normalized)
    ? POS_WEIGHT_UNIT
    : POS_PIECE_UNIT;
};

export const isPosWeightUnit = (value: unknown) =>
  normalizePosMeasureUnit(value) === POS_WEIGHT_UNIT;

export const roundPosQuantity = (value: number, unit: unknown) => {
  const quantity = Number(value);
  if (!Number.isFinite(quantity)) return 0;
  return isPosWeightUnit(unit)
    ? Math.round(quantity * POS_WEIGHT_STOCK_SCALE) / POS_WEIGHT_STOCK_SCALE
    : Math.floor(quantity);
};

export const toPosStoredStockQuantity = (value: number, unit: unknown) => {
  const quantity = Math.max(0, roundPosQuantity(value, unit));
  return isPosWeightUnit(unit)
    ? Math.round(quantity * POS_WEIGHT_STOCK_SCALE)
    : quantity;
};

export const fromPosStoredStockQuantity = (value: number, unit: unknown) => {
  const quantity = Math.max(0, Number(value) || 0);
  return isPosWeightUnit(unit)
    ? Math.round(quantity) / POS_WEIGHT_STOCK_SCALE
    : Math.floor(quantity);
};

export const formatPosQuantity = (value: number, unit: unknown) => {
  const normalizedUnit = normalizePosMeasureUnit(unit);
  const quantity = roundPosQuantity(value, normalizedUnit);
  return `${quantity.toLocaleString("mn-MN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: normalizedUnit === POS_WEIGHT_UNIT ? 3 : 0,
  })} ${normalizedUnit === POS_WEIGHT_UNIT ? "кг" : "ш"}`;
};

export interface PosProduct {
  id: string;
  sku: string;
  barcode?: string | null;
  barcodeAliases?: string[];
  name: string;
  imageUrl?: string | null;
  price: number;
  wholesalePrice?: number | null;
  orderPrice?: number | null;
  stockQty: number;
  expiryDate?: string | null;
  taxType?: "VAT_ABLE" | "VAT_FREE" | "VAT_ZERO" | "NOT_VAT";
  taxRate?: number;
  cityTaxRate?: number;
  classificationCode?: string;
  taxProductCode?: string | null;
  measureUnit?: PosMeasureUnit;
  isActive: boolean;
  categoryName?: string | null;
}

export interface CartLine {
  employeePricing?: {
    quoteId: string;
    employeeName: string;
    discountPercent: number | null;
    original: { unitPrice: number; priceType: PosPriceType; discountAmount: number };
  };
  clubMembership?: import("./mgl-club-pos").MglClubPosMembership;
  productId: string;
  name: string;
  imageUrl?: string | null;
  unitPrice: number;
  priceType: PosPriceType;
  baseUnitPrice: number;
  wholesalePrice?: number | null;
  orderPrice?: number | null;
  qty: number;
  stockQty: number;
  taxType?: "VAT_ABLE" | "VAT_FREE" | "VAT_ZERO" | "NOT_VAT";
  taxRate: number;
  cityTaxRate?: number;
  classificationCode?: string;
  taxProductCode?: string | null;
  measureUnit?: PosMeasureUnit;
  discountAmount: number;
}

export interface PosCart {
  lines: CartLine[];
  note?: string;
}

export interface CartTotals {
  subTotal: number;
  taxTotal: number;
  discountTotal: number;
  grandTotal: number;
}

// ─── Sale ────────────────────────────────────────────────────────────────────

export interface SalePaymentLine {
  cash?: CashPaymentDetails;
  method: SalePaymentMethod;
  amount: number;
  attemptId?: string;
  transactionId?: string;
  invoiceId?: string;
  credit?: SaleCreditPaymentMeta;
}

export interface RegisteredCreditBorrower {
  id: string;
  fullName: string;
  phoneNumber: string;
  email: string | null;
}

export interface PosCreditVoucherBalance {
  store: string;
  amount: number;
  remaining: number;
}

export function parsePosCreditVoucherCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(?:https:\/\/vendor\.mglstore\.mn\/gift\/)?(MGL[0-9a-f]{24})\/?$/i.exec(value.trim());
  return match ? match[1].toUpperCase() : null;
}

export interface PosCreditVoucherDetails extends PosCreditVoucherBalance {
  borrower: Pick<RegisteredCreditBorrower, "id" | "fullName" | "phoneNumber">;
}

export interface SaleCreditPaymentMeta {
  voucherCode?: string;
  borrowerUserId?: string;
    workplace?: string;
    department?: string;
    jobTitle?: string;
  targetType: "COMPANY" | "CUSTOMER";
  borrowerId: string;
  borrowerName: string;
  borrowerPhone?: string;
  borrowerEmail?: string;
  borrowerAddress?: string;
  employeeId?: string;
  employeeName?: string;
  termMonths: number;
  monthlyInterestRate: number;
  principal: number;
  totalInterest: number;
  totalDue: number;
  dueDate: string;
  note?: string;
}

export interface PosCreditBorrower {
  borrowerUserId?: string | null;
  workplace?: string | null;
  department?: string | null;
  jobTitle?: string | null;
  id: string;
  targetType: "COMPANY" | "CUSTOMER";
  borrowerId: string;
  borrowerName: string;
  borrowerPhone?: string | null;
  borrowerEmail?: string | null;
  borrowerAddress?: string | null;
  employeeId?: string | null;
  employeeName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SalePayload {
  clubMembershipPhone?: string;
  shiftId: string;
  branchId: string;
  registerId?: string;
  organizationId?: string;
  clientSaleId?: string;
  paymentMethod: string;
  paymentBreakdown?: SalePaymentLine[];
  loyalty?: {
    mode: "EARN" | "REDEEM" | "NONE";
    phone?: string;
    redeemPoints?: number;
    redeemSessionId?: string;
  };
  totalPaid?: number;
  remaining?: number;
  status?: "PARTIAL" | "PAID";
  lines: Array<{
    productId: string;
    qty: number;
    unitPrice: number;
    priceType: PosPriceType;
    discountAmount: number;
    taxType?: "VAT_ABLE" | "VAT_FREE" | "VAT_ZERO" | "NOT_VAT";
    taxRate: number;
    cityTaxRate?: number;
    classificationCode?: string;
    taxProductCode?: string | null;
    measureUnit?: string;
  }>;
  note?: string;
}

// ─── Shift ───────────────────────────────────────────────────────────────────

export type ShiftStatus = "OPEN" | "CLOSED";
export type CashDrawerEventType = "PAID_IN" | "PAID_OUT" | "OPEN_DRAWER";

export interface CashDenominationCount {
  denomination: number;
  count: number;
  total: number;
}

export interface CashDrawerEvent {
  id: string;
  organizationId: string;
  branchId: string;
  registerId: string | null;
  shiftId: string;
  cashierId: string;
  cashierName?: string;
  type: CashDrawerEventType;
  amount: number;
  note: string | null;
  createdAt: string;
}

export interface CashDrawerSummary {
  shift: PosShift;
  events: CashDrawerEvent[];
  openingCash: number;
  cashSales: number;
  paidIn: number;
  paidOut: number;
  expectedCash: number;
  countedCash: number | null;
  cashDifference: number | null;
  cashCount: CashDenominationCount[];
}

export interface PosShift {
  id: string;
  mode: PosRegisterMode;
  organizationId?: string;
  cashierId: string;
  cashierName: string;
  branchId: string;
  branchName?: string;
  registerId?: string | null;
  registerName?: string | null;
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  closingCash: number | null;
  expectedCash: number;
  cashDifference?: number | null;
  cashCount?: CashDenominationCount[];
  cashCountedAt?: string | null;
  note?: string | null;
  status: ShiftStatus;
}

export interface PosShiftHistoryItem extends PosShift {
  organizationId: string;
  branchName: string;
  registerId: string | null;
  registerName: string | null;
  cashDifference: number | null;
  cashCount: CashDenominationCount[];
  cashCountedAt?: string | null;
  note: string | null;
  salesCount: number;
  totalSales: number;
  cashSales: number;
  paidIn: number;
  paidOut: number;
  cardSales: number;
  qpaySales: number;
  creditSales: number;
  mixedSales: number;
}

export interface PosShiftHistoryResponse {
  shifts: PosShiftHistoryItem[];
}

export interface OpenShiftPayload {
  branchId: string;
  registerId?: string;
  openingCash: number;
}

export interface CloseShiftPayload {
  shiftId: string;
  closingCash: number;
  cashCount?: CashDenominationCount[];
  note?: string;
}

// ─── Receipt ─────────────────────────────────────────────────────────────────

export interface ReceiptLine {
  sku?: string | null;
  barcode?: string | null;
  discount?: number;
  unitCost?: number | null;
  costTotal?: number | null;
  catalog?: { category: string | null; description: string | null };
  productId: string;
  name: string;
  qty: number;
  unitPrice: number;
  priceType?: PosPriceType;
  taxAmount: number;
  taxType?: "VAT_ABLE" | "VAT_FREE" | "VAT_ZERO" | "NOT_VAT";
  taxRate?: number;
  cityTaxRate?: number;
  cityTaxAmount?: number;
  classificationCode?: string;
  taxProductCode?: string | null;
  measureUnit?: string;
  lineTotal: number;
}

export interface PosReceipt {
  voucher?: PosCreditVoucherBalance;
  clubMembership?: import("./mgl-club-pos").MglClubPosMembership | null;
  registerName?: string | null;
  shiftId?: string;
  cashierEmail?: string;
  id: string;
  receiptNo: string;
  branchName: string;
  cashierName: string;
  cashierId?: string;
  paymentMethod: string;
  status?: string;
  voidedAt?: string | null;
  ebarimt?: {
    totalVAT?: number;
    totalCityTax?: number;
    status?: string | null;
    billId?: string | null;
    receiptId?: string | null;
    qrData?: string | null;
    lottery?: string | null;
    date?: string | null;
    error?: string | null;
    syncedAt?: string | null;
    receiptType?: "B2C" | "B2B" | null;
    customerName?: string | null;
    customerTin?: string | null;
    customerRegNo?: string | null;
  } | null;
  paymentBreakdown?: Array<{
    cash?: CashPaymentDetails;
    method: string;
    amount: number;
    transactionId?: string;
    invoiceId?: string;
    attemptId?: string;
    traceno?: string | null;
    terminalId?: string | null;
  }>;
  loyalty?: {
    mode: string;
    phone: string;
    earnedPoints: number;
    redeemedPoints: number;
    balanceAfter: number | null;
    earnRate: number;
    membershipBadge: string;
  } | null;
  credit?: {
    id: string;
    customerId?: string | null;
    status: string;
    targetType: string;
    borrowerId: string;
    borrowerName: string;
    borrowerPhone?: string | null;
    borrowerEmail?: string | null;
    borrowerAddress?: string | null;
    employeeId?: string | null;
    employeeName?: string | null;
    principalAmount: number;
    monthlyInterestRate: number;
    totalInterest: number;
    totalDue: number;
    termMonths: number;
    dueDate?: string | null;
    paidAt?: string | null;
    paidAmount?: number | null;
    paymentMethod?: string | null;
    paymentNote?: string | null;
  } | null;
  createdAt: string;
  lines: ReceiptLine[];
  subTotal: number;
  taxTotal: number;
  discountTotal: number;
  grandTotal: number;
}
