import type {
  RestaurantQrOrderMode,
  CardAttempt,
  CashDenominationCount,
  CashDrawerSummary,
  PosCreditBorrower,
  PosReceipt,
  PosShift,
  PosShiftHistoryResponse,
  SaleCreditPaymentMeta,
} from "@mgl/types";
import { EBARIMT_RESTAURANT_SELF_SERVICE_CLASSIFICATION_CODE } from "@mgl/types";
import { API, authFetch } from "@/lib/api";
import type { DeferredCardCheckout, MinuTerminalBlock } from "@mgl/types";
import { hasEmployeePricing } from "@mgl/types";

export async function getDeferredRestaurantCards(registerId: string) {
  return readApiResponse<{ checkouts: DeferredCardCheckout[]; terminalBlock?: MinuTerminalBlock | null }>(await authFetch(
    `${API}/pos/payments/card/deferred?${new URLSearchParams({ registerId })}`, { cache: "no-store" }));
}

export async function releaseRestaurantCardTerminal(registerId: string, attemptId: string, credential: string) {
  return readApiResponse<{ attemptId: string }>(await authFetch(
    `${API}/pos/payments/card/terminal-block/${encodeURIComponent(attemptId)}/release`, {
      method: "POST", body: JSON.stringify({ registerId, credential, confirmedTerminalClosedAndUnpaid: true }),
    },
  ));
}
export async function deferRestaurantCard(registerId: string, attemptId: string, clientSaleId: string, snapshot: string) {
  return readApiResponse<DeferredCardCheckout>(await authFetch(`${API}/pos/payments/card/deferred/${encodeURIComponent(attemptId)}`, {
    method: "POST", body: JSON.stringify({ registerId, clientSaleId, snapshot, kind: "SELF_SERVICE" }),
  }));
}
export async function acknowledgeDeferredRestaurantCard(registerId: string, attemptId: string) {
  return readApiResponse<DeferredCardCheckout>(await authFetch(`${API}/pos/payments/card/deferred/${encodeURIComponent(attemptId)}`, {
    method: "POST", body: JSON.stringify({ registerId, resume: true }),
  }));
}

export const EBARIMT_CAFE_BEVERAGE_CLASSIFICATION_CODE = "6340000";

export function getRestaurantMenuClassificationCode(mode: unknown) {
  return String(mode ?? "")
    .trim()
    .toUpperCase() === "CAFE"
    ? EBARIMT_CAFE_BEVERAGE_CLASSIFICATION_CODE
    : EBARIMT_RESTAURANT_SELF_SERVICE_CLASSIFICATION_CODE;
}

export type RestaurantPosRegister = {
  id: string;
  mode: "RETAIL" | "RESTAURANT" | "SELF_SERVICE";
  name: string;
  label: string | null;
  branchId: string;
  organizationId: string;
  isActive: boolean;
  cardEnabled: boolean;
  cardProviderType: string | null;
  cardTerminalId: string | null;
  terminalBridgeUrl: string | null;
  hasOwnCardTerminal?: boolean;
  cardTerminalSource?:
    | "REGISTER"
    | "ORG_REGISTER"
    | "CARD_TERMINAL_REQUEST"
    | null;
  cardTerminalSourceRegisterId?: string | null;
  cardTerminalSourceRequestId?: string | null;
  qpayEnabled: boolean;
  ebarimtEnabled: boolean;
  ebarimtPosApiUrl: string | null;
  ebarimtMerchantTin: string | null;
  ebarimtPosNo: string | null;
  ebarimtMerchantName: string | null;
  minuAgentEnabled?: boolean;
  minuAgentUsername?: string | null;
  minuAgentBranchId?: string | null;
  minuAgentConnectedAt?: string | null;
  minuAgentPasswordSet?: boolean;
  branch: {
    id: string;
    name: string;
  };
};

export type RestaurantPosProduct = {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  imageUrl: string | null;
  price: number;
  stockQty: number;
  taxType: "VAT_ABLE" | "VAT_FREE" | "VAT_ZERO" | "NOT_VAT";
  taxRate: number;
  cityTaxRate: number;
  classificationCode: string;
  taxProductCode: string | null;
  measureUnit: string;
  isActive: boolean;
  isRestaurantMenuItem: boolean;
  isTakeawayAvailable: boolean;
  takeawayPackagingFee: number;
  isSoldByPiece: boolean;
  pieceSmallPackSize: number;
  pieceSmallPackFee: number;
  pieceLargePackSize: number;
  pieceLargePackFee: number;
  menuCategory: string | null;
  kitchenStation: "HOT_KITCHEN" | "COLD_KITCHEN" | "BAR" | null;
  preparationMinutes: number | null;
};

export type CafeDailyStockItem = {
  productId: string;
  name: string;
  sku: string | null;
  unit: string;
  imageUrl: string | null;
  isActive: boolean;
  menuCategory: string | null;
  categoryName: string;
  openingQty: number;
  receivedQty: number;
  soldQty: number;
  wasteQty: number;
  remainingQty: number;
  note: string;
  updatedAt: string | null;
};

export type CafeDailyStockResponse = {
  unclassifiedCount: number;
  date: string;
  branch: { id: string; name: string };
  totals: {
    openingQty: number;
    receivedQty: number;
    soldQty: number;
    wasteQty: number;
    remainingQty: number;
  };
  negativeCount: number;
  items: CafeDailyStockItem[];
  receipts: Array<{
    id: string;
    batchId: string;
    productId: string;
    productName: string;
    unit: string;
    quantity: number;
    note: string;
    createdAt: string;
    receivedBy: string;
    voidedAt: string | null;
    voidedBy: string | null;
  }>;
};

export type CafeRegularCustomer = {
  id: string;
  profileType: "REGULAR_CUSTOMER" | "EMPLOYEE";
  employeePrices?: Record<string, number>;
  employeeAtCost?: boolean;
  name: string;
  phone: string;
  normalizedPhone: string;
  discountPercent: number;
  isActive: boolean;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
  saleCount: number;
};

export type CafeRegularCustomerLookup =
  | { found: false; phone: string }
  | { found: true; customer: CafeRegularCustomer };

export type RestaurantTicketLine = {
  applyDiscount?: boolean;
  discountPercent?: number;
  id: string;
  productId: string;
  name: string;
  price: number;
  qty: number;
  sentQty: number;
  note: string;
  kitchenStation: string | null;
  preparationMinutes: number | null;
};

export type RestaurantTicket = {
  id: string;
  employeePriceQuoteId?: string;
  ticketNo: string;
  organizationId: string;
  branchId: string;
  shiftId: string;
  tableId: string | null;
  orderMode: "DINE_IN" | "TO_GO" | "DELIVERY";
  status:
    | "OPEN"
    | "KITCHEN"
    | "READY"
    | "SERVED"
    | "PAID"
    | "CLOSED"
    | "CANCELLED";
  guestCount: number;
  note: string | null;
  openedAt: string;
  sentAt: string | null;
  closedAt: string | null;
  total: number;
  unsentCount: number;
  items: RestaurantTicketLine[];
  kitchenTickets: Array<{
    id: string;
    kitchenTicketNo: string;
    status: "NEW" | "PREPARING" | "READY" | "SERVED" | "CANCELLED";
    sentAt: string;
  }>;
};

export type RestaurantMealContract = {
  id: string;
  organizationId: string;
  customerOrganization: string;
  customerRegisterNo: string | null;
  startDate: string;
  endDate: string;
  status: "ACTIVE" | "INACTIVE";
  activeNow: boolean;
  pinConfigured: boolean;
  note: string | null;
  chargeCount: number;
  createdAt: string;
  updatedAt: string;
};

export type RestaurantMealContractOption = {
  id: string;
  customerOrganization: string;
  customerRegisterNo: string | null;
  endDate: string;
};

export type RestaurantMealVerification = {
  contract: {
    id: string;
    customerOrganization: string;
    endDate: string;
  };
};

export type RestaurantMealCheckoutResult = {
  id: string;
  ticketId: string;
  ticketNo: string;
  amount: number;
  packagingFee: number;
  orderedAt: string;
  companyName: string;
};

export type RestaurantMealReport = {
  from: string;
  to: string;
  orderCount: number;
  total: number;
  companies: Array<{
    contractId: string;
    companyName: string;
    registerNo: string | null;
    orderCount: number;
    total: number;
  }>;
  charges: Array<{
    id: string;
    contractId: string;
    companyName: string;
    registerNo: string | null;
    branchId: string;
    branchName: string;
    ticketNo: string;
    orderMode: "DINE_IN" | "TO_GO" | "DELIVERY";
    amount: number;
    packagingFee: number;
    orderedAt: string;
    note: string | null;
    items: Array<{
      id: string;
      productId: string;
      productName: string;
      qty: number;
      unitPrice: number;
      lineTotal: number;
    }>;
  }>;
};

export type RestaurantDiningTable = {
  id: string;
  code: string;
  label: string;
  qrToken: string | null;
  zone: string;
  seats: number;
  status: "FREE" | "OPEN" | "KITCHEN" | "READY" | "PAID";
  total: number;
  currentTicket: RestaurantTicket | null;
  currentTickets?: RestaurantTicket[];
};

export type RestaurantMenuCategory = {
  id: string;
  code: string;
  name: string;
  sortOrder: number;
  productCount: number;
};

export type RestaurantDiscountSchedule = {
  organizationId: string;
  isEnabled: boolean;
  percent: number;
  startTime: string;
  endTime: string;
  timeZone: string;
  isActive: boolean;
};

export type RestaurantPublicMenuProduct = {
  id: string;
  name: string;
  imageUrl: string | null;
  price: number;
  stockQty: number;
  taxType: "VAT_ABLE" | "VAT_FREE" | "VAT_ZERO" | "NOT_VAT";
  taxRate: number;
  cityTaxRate: number;
  classificationCode: string;
  taxProductCode: string | null;
  menuCategory: RestaurantPosProduct["menuCategory"];
  kitchenStation: RestaurantPosProduct["kitchenStation"];
  preparationMinutes: number | null;
};

export type RestaurantPublicMenu = {
  menuKind: "TABLE" | "DELIVERY";
  organization: {
    id: string;
    name: string;
  };
  branch: {
    id: string;
    name: string;
  };
  table: {
    id: string;
    code: string;
    label: string;
    zone: string;
    seats: number;
  } | null;
  orderingAvailable: boolean;
  categories: RestaurantMenuCategory[];
  products: RestaurantPublicMenuProduct[];
};

export type RestaurantCreditSaleLine = {
  id: string;
  productId: string;
  productName: string;
  productSku: string | null;
  qty: number;
  unitPrice: number;
  taxAmount: number;
  discount: number;
  lineTotal: number;
};

export type RestaurantCreditSale = {
  id: string;
  customerId: string | null;
  saleId: string;
  receiptNo: string;
  status: string;
  targetType: string;
  borrowerId: string;
  borrowerName: string;
  borrowerPhone: string | null;
  borrowerEmail: string | null;
  borrowerAddress: string | null;
  employeeId: string | null;
  employeeName: string | null;
  principalAmount: number;
  monthlyInterestRate: number;
  totalInterest: number;
  totalDue: number;
  termMonths: number;
  dueDate: string | null;
  paidAt: string | null;
  paidAmount: number | null;
  paymentMethod: string | null;
  paymentNote: string | null;
  createdAt: string;
  lines: RestaurantCreditSaleLine[];
};

export type RestaurantSalesHistoryLine = {
  productId: string;
  productName: string;
  productSku: string | null;
  qty: number;
  unitPrice: number;
  taxAmount: number;
  taxType: string;
  taxRate: number;
  cityTaxRate: number;
  cityTaxAmount: number;
  classificationCode: string | null;
  taxProductCode: string | null;
  measureUnit: string | null;
  discount: number;
  lineTotal: number;
};

export type RestaurantSalesHistoryItem = {
  id: string;
  receiptNo: string;
  ticketNo: string | null;
  orderMode: "DINE_IN" | "TO_GO" | "DELIVERY" | null;
  branchName: string;
  registerId: string | null;
  registerName: string | null;
  cashierName: string;
  paymentMethod: string;
  status: string;
  voidedAt: string | null;
  voidReason: string | null;
  ebarimt: PosReceipt["ebarimt"];
  subtotal: number;
  taxTotal: number;
  discountTotal: number;
  grandTotal: number;
  createdAt: string;
  lines: RestaurantSalesHistoryLine[];
};

export type RestaurantSalesHistoryResponse = {
  total: number;
  page: number;
  limit: number;
  pages: number;
  sales: RestaurantSalesHistoryItem[];
};

export type KitchenTicketStatus =
  | "NEW"
  | "PREPARING"
  | "READY"
  | "SERVED"
  | "CANCELLED";

export type RestaurantKitchenBranch = {
  id: string;
  name: string;
};

export type RestaurantKitchenTicket = {
  id: string;
  kitchenTicketNo: string;
  orderCompleted?: boolean;
  organizationId: string;
  branchId: string;
  status: KitchenTicketStatus;
  sentAt: string;
  startedAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
  restaurantTicket: {
    id: string;
    ticketNo: string;
    orderMode: "DINE_IN" | "TO_GO" | "DELIVERY";
    status: RestaurantTicket["status"];
    table: {
      id: string;
      code: string;
      label: string;
      zone: string;
    } | null;
  };
  items: Array<{
    id: string;
    productId: string;
    name: string;
    qty: number;
    note: string;
    kitchenStation: string | null;
    preparationMinutes: number | null;
  }>;
};

type CreateRestaurantCashSalePayload = {
  source?: "SELF_SERVICE";
  shiftId: string;
  branchId: string;
  registerId: string;
  organizationId: string;
  clientSaleId: string;
  restaurantTicketId: string;
  total: number;
  packagingFee?: number;
  regularCustomerPhone?: string;
  employeePriceQuoteId?: string;
  note: string;
  lines: Array<{
    productId: string;
    qty: number;
    unitPrice: number;
    discountAmount: number;
    taxRate: number;
  }>;
};

type CreateRestaurantSalePayload = CreateRestaurantCashSalePayload & {
  paymentMethod: "CASH" | "CARD" | "QPAY" | "CREDIT";
  cardAttemptId?: string;
  cardTransactionId?: string;
  qpayInvoiceId?: string;
  credit?: SaleCreditPaymentMeta;
};

export type RestaurantCardTerminalProvider = "ANDROID_PGW" | "MINU_AGENT";

export type RestaurantCardTerminalConnectInput =
  | {
      registerId: string;
      useExisting: true;
    }
  | {
      registerId: string;
      providerType: "ANDROID_PGW";
      terminalBridgeUrl?: string;
    }
  | {
      registerId: string;
      providerType: "MINU_AGENT";
      cardTerminalId: string;
      minuAgentUsername?: string;
      minuAgentPassword?: string;
      minuAgentBranchId?: string;
    };

export type RestaurantClientBridgeChargeResult = {
  status?: string;
  transactionId?: string;
  message?: string;
  [key: string]: unknown;
};

type RestaurantClientBridgeHealth = {
  ok?: boolean;
  provider?: string;
  message?: string;
  serialPath?: string;
  raw?: string;
  [key: string]: unknown;
};

export type RestaurantPosQPayDeepLink = {
  name?: string;
  description?: string;
  logo?: string;
  link: string;
};

export type RestaurantPosQPayInvoice = {
  invoiceId: string;
  providerInvoiceId?: string;
  amount: number;
  qrText: string;
  qrImage?: string;
  deepLinks?: RestaurantPosQPayDeepLink[];
  status: "PENDING" | "PAID" | "EXPIRED";
  expiresAt: string;
  paidAt?: string | null;
  createdAt: string;
};

export class RestaurantPosApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) { super(message); }
}

async function readApiResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "message" in payload
        ? String(payload.message)
        : `POS хүсэлт амжилтгүй (HTTP ${response.status})`;
    throw new RestaurantPosApiError(message, response.status, typeof payload?.code === "string" ? payload.code : undefined);
  }
  return payload as T;
}

export async function getRestaurantPosRegisters(
  mode: "RESTAURANT" | "SELF_SERVICE" = "RESTAURANT",
) {
  const response = await authFetch(`${API}/pos/registers/mine?mode=${mode}`, {
    cache: "no-store",
  });
  const preferredRegisters =
    await readApiResponse<RestaurantPosRegister[]>(response);
  if (preferredRegisters.length > 0) return preferredRegisters;

  const compatibleMode = mode === "RESTAURANT" ? "SELF_SERVICE" : "RESTAURANT";
  const compatibleResponse = await authFetch(
    `${API}/pos/registers/mine?mode=${compatibleMode}`,
    { cache: "no-store" },
  );
  return readApiResponse<RestaurantPosRegister[]>(compatibleResponse);
}

export async function getAllRestaurantPosRegisters() {
  const response = await authFetch(`${API}/pos/registers/mine`, {
    cache: "no-store",
  });
  return readApiResponse<RestaurantPosRegister[]>(response);
}

export async function connectRestaurantCardTerminal(
  input: RestaurantCardTerminalConnectInput,
) {
  const { registerId, ...body } = input;
  const response = await authFetch(
    `${API}/pos/registers/${encodeURIComponent(registerId)}/card-terminal/connect`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
  return readApiResponse<RestaurantPosRegister>(response);
}

export async function createRestaurantCardAttempt(input: {
  signal?: AbortSignal;
  attemptId?: string;
  saleIdentity?: { clientSaleId: string; restaurantTicketId: string };
  amount: number;
  terminalId?: string | null;
  bridgeUrl?: string | null;
  registerId: string;
  organizationId: string;
  clientBridge?: boolean;
  standaloneCard?: boolean;
}) {
  const endpoint = input.standaloneCard ? "authorize-v2" : "authorize";
  const response = await authFetch(`${API}/pos/payments/card/${endpoint}`, {
    method: "POST",
    signal: input.signal,
    body: JSON.stringify({
      attemptId: input.attemptId,
      saleIdentity: input.saleIdentity,
      amount: input.amount,
      terminalId: input.terminalId || "terminal-1",
      bridgeUrl: input.bridgeUrl || null,
      registerId: input.registerId,
      organizationId: input.organizationId,
      clientBridge: input.clientBridge === true,
    }),
  });
  return readApiResponse<CardAttempt>(response);
}

export async function getRestaurantCardAttemptStatus(attemptId: string, signal?: AbortSignal) {
  const response = await authFetch(
    `${API}/pos/payments/card/status/${encodeURIComponent(attemptId)}`,
    { cache: "no-store", signal },
  );
  return readApiResponse<CardAttempt>(response);
}

export async function submitRestaurantClientBridgeResult(input: {
  attemptId: string;
  result: RestaurantClientBridgeChargeResult;
}) {
  const response = await authFetch(
    `${API}/pos/payments/card/client-bridge-result`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return readApiResponse<CardAttempt>(response);
}

async function getRestaurantClientBridgeHealth(
  bridgeUrl: string,
  signal?: AbortSignal,
): Promise<RestaurantClientBridgeHealth> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8_000);
  const abortFromCaller = () => controller.abort();

  try {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    signal?.addEventListener("abort", abortFromCaller, { once: true });

    const response = await fetch(`${bridgeUrl}/health`, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    const data = (await response
      .json()
      .catch(() => ({}))) as RestaurantClientBridgeHealth;
    if (!response.ok) {
      throw new Error(
        String(data.message || `Bridge health HTTP ${response.status}`),
      );
    }
    return data;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("POS bridge health шалгах хугацаа дууслаа");
    }
    throw error;
  } finally {
    signal?.removeEventListener("abort", abortFromCaller);
    window.clearTimeout(timeout);
  }
}

export async function chargeRestaurantClientBridge(input: {
  bridgeUrl: string;
  attemptId: string;
  amount: number;
  terminalId: string;
  signal?: AbortSignal;
}): Promise<RestaurantClientBridgeChargeResult> {
  const bridgeUrl = input.bridgeUrl.replace(/\/$/, "");
  const health = await getRestaurantClientBridgeHealth(bridgeUrl, input.signal);
  const provider = String(health.provider || "").toLowerCase();

  if (provider && provider !== "android-pgw") {
    throw new Error(
      `POS bridge provider ${health.provider} байна. BRIDGE_PROVIDER=android-pgw болгож bridge restart хийнэ үү.`,
    );
  }

  if (health.ok === false) {
    throw new Error(
      health.message || "Android PGW terminal холбогдоогүй байна",
    );
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 120_000);
  const abortFromCaller = () => controller.abort();

  try {
    if (input.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    input.signal?.addEventListener("abort", abortFromCaller, { once: true });

    const response = await fetch(`${bridgeUrl}/charge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        attemptId: input.attemptId,
        amount: input.amount,
        terminalId: input.terminalId,
      }),
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await response.text();
    let data: RestaurantClientBridgeChargeResult = {};
    if (text) {
      try {
        data = JSON.parse(text) as RestaurantClientBridgeChargeResult;
      } catch {
        data = { status: "FAILED", message: text.slice(0, 220) };
      }
    }

    if (!response.ok) {
      throw new Error(String(data.message || `Bridge HTTP ${response.status}`));
    }
    return data;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("Terminal хариу өгөх хугацаа дууслаа");
    }
    throw error;
  } finally {
    input.signal?.removeEventListener("abort", abortFromCaller);
    window.clearTimeout(timeout);
  }
}

export async function getCurrentRestaurantPosShift() {
  const response = await authFetch(
    `${API}/pos/shifts/current?mode=RESTAURANT`,
    {
      cache: "no-store",
    },
  );
  return readApiResponse<PosShift | null>(response);
}

export async function openRestaurantPosShift(input: {
  branchId: string;
  registerId?: string;
  openingCash: number;
  source?: "RESTAURANT" | "SELF_SERVICE";
}) {
  const response = await authFetch(`${API}/pos/shifts/open`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return readApiResponse<PosShift>(response);
}

export async function closeRestaurantPosShift(input: {
  shiftId: string;
  closingCash: number;
  cashCount?: CashDenominationCount[];
  note?: string;
}) {
  const response = await authFetch(`${API}/pos/shifts/close`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return readApiResponse<PosShift>(response);
}

export async function getRestaurantCashDrawerSummary(
  shiftId: string,
  signal?: AbortSignal,
) {
  const response = await authFetch(
    `${API}/pos/shifts/${encodeURIComponent(shiftId)}/drawer`,
    {
      cache: "no-store",
      signal,
    },
  );
  return readApiResponse<CashDrawerSummary>(response);
}

export async function getRestaurantShiftHistory(
  input: {
    branchId?: string;
    status?: "OPEN" | "CLOSED";
    from?: string;
    to?: string;
    limit?: number;
  } = {},
  signal?: AbortSignal,
) {
  const params = new URLSearchParams();
  params.set("mode", "RESTAURANT");
  if (input.branchId) params.set("branchId", input.branchId);
  if (input.status) params.set("status", input.status);
  if (input.from) params.set("from", input.from);
  if (input.to) params.set("to", input.to);
  if (input.limit) params.set("limit", String(input.limit));
  const response = await authFetch(
    `${API}/pos/shifts/history?${params.toString()}`,
    {
      cache: "no-store",
      signal,
    },
  );
  return readApiResponse<PosShiftHistoryResponse>(response);
}

export async function getRestaurantPosProducts(
  branchId: string,
  options?: { restaurantMenuOnly?: boolean },
) {
  const params = new URLSearchParams({ branchId });
  if (options?.restaurantMenuOnly !== false) {
    params.set("restaurantMenu", "1");
  } else {
    params.set("includeAllSupplyTypes", "1");
  }
  const response = await authFetch(`${API}/pos/products?${params.toString()}`, {
    cache: "no-store",
  });
  const products = await readApiResponse<RestaurantPosProduct[]>(response);
  return products.map((product) => ({
    ...product,
    imageUrl:
      product.imageUrl &&
      (product.imageUrl.startsWith("data:image/") ||
        product.imageUrl.includes("/storage/v1/object/public/"))
        ? `${API}/products/${encodeURIComponent(product.id)}/primary-image`
        : product.imageUrl,
  }));
}

export async function getCafeDailyStock(input: {
  branchId: string;
  date: string;
}) {
  const params = new URLSearchParams({
    branchId: input.branchId,
    date: input.date,
  });
  const response = await authFetch(
    `${API}/restaurant/pos/cafe-daily-stock?${params.toString()}`,
    { cache: "no-store" },
  );
  return readApiResponse<CafeDailyStockResponse>(response);
}

export async function saveCafeDailyStock(input: {
  branchId: string;
  date: string;
  items: Array<{
    productId: string;
    openingQty: number;
    wasteQty: number;
    note: string;
  }>;
}) {
  const response = await authFetch(`${API}/restaurant/pos/cafe-daily-stock`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
  return readApiResponse<CafeDailyStockResponse>(response);
}

export async function createCafeDailyStockReceipt(input: {
  branchId: string;
  date: string;
  note: string;
  items: Array<{ productId: string; quantity: number }>;
}) {
  const response = await authFetch(
    `${API}/restaurant/pos/cafe-daily-stock/receipts`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return readApiResponse<CafeDailyStockResponse>(response);
}

export async function voidCafeDailyStockReceipt(input: { receiptId: string }) {
  const response = await authFetch(
    `${API}/restaurant/pos/cafe-daily-stock/receipts/${encodeURIComponent(input.receiptId)}`,
    { method: "DELETE" },
  );
  return readApiResponse<CafeDailyStockResponse>(response);
}

export async function getCafeRegularCustomers(input: {
  organizationId: string;
  search?: string;
}) {
  const params = new URLSearchParams({ organizationId: input.organizationId });
  if (input.search?.trim()) params.set("search", input.search.trim());
  const response = await authFetch(
    `${API}/pos/cafe-regular-customers?${params.toString()}`,
    { cache: "no-store" },
  );
  return readApiResponse<{
    customers: CafeRegularCustomer[];
    total: number;
  }>(response);
}

export async function lookupCafeRegularCustomer(input: {
  organizationId: string;
  phone: string;
  productIds: string[];
}) {
  const response = await authFetch(`${API}/pos/cafe-regular-customers/lookup`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  const result = await readApiResponse<CafeRegularCustomerLookup>(response);
  if (hasEmployeePricing(input.organizationId) && result.found && result.customer.profileType === "EMPLOYEE" && !result.customer.employeePrices) {
    throw new Error("Ажилтны үнийг авч чадсангүй. Дахин шалгана уу.");
  }
  return result;
}

export async function createCafeRegularCustomer(input: {
  organizationId: string;
  name: string;
  phone: string;
  employeeAtCost?: boolean;
  discountPercent?: number;
}) {
  const response = await authFetch(`${API}/pos/cafe-regular-customers`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return readApiResponse<CafeRegularCustomer>(response);
}

export async function updateCafeRegularCustomer(
  customerId: string,
  input: Partial<
    Pick<CafeRegularCustomer, "name" | "phone" | "discountPercent" | "employeeAtCost" | "isActive">
  >,
) {
  const response = await authFetch(
    `${API}/pos/cafe-regular-customers/${encodeURIComponent(customerId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return readApiResponse<CafeRegularCustomer>(response);
}

export async function getRestaurantMenuCategories(organizationId: string) {
  const params = new URLSearchParams({ organizationId });
  const response = await authFetch(
    `${API}/restaurant/pos/menu-categories?${params.toString()}`,
    { cache: "no-store" },
  );
  return readApiResponse<RestaurantMenuCategory[]>(response);
}

export async function getRestaurantDiscountSchedule(organizationId: string) {
  const params = new URLSearchParams({ organizationId });
  const response = await authFetch(
    `${API}/restaurant/pos/discount-schedule?${params.toString()}`,
    { cache: "no-store" },
  );
  return readApiResponse<RestaurantDiscountSchedule>(response);
}

export async function updateRestaurantDiscountSchedule(input: {
  organizationId: string;
  isEnabled: boolean;
  percent: number;
  startTime: string;
  endTime: string;
}) {
  const response = await authFetch(`${API}/restaurant/pos/discount-schedule`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
  return readApiResponse<RestaurantDiscountSchedule>(response);
}

export async function createRestaurantMenuCategory(input: {
  organizationId: string;
  name: string;
}) {
  const response = await authFetch(`${API}/restaurant/pos/menu-categories`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return readApiResponse<RestaurantMenuCategory>(response);
}

export async function updateRestaurantMenuCategory(input: {
  id: string;
  name: string;
}) {
  const response = await authFetch(
    `${API}/restaurant/pos/menu-categories/${encodeURIComponent(input.id)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ name: input.name }),
    },
  );
  return readApiResponse<RestaurantMenuCategory>(response);
}

export async function deleteRestaurantMenuCategory(id: string) {
  const response = await authFetch(
    `${API}/restaurant/pos/menu-categories/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  return readApiResponse<{ ok: true; detachedProducts: number }>(response);
}

export async function getRestaurantMealContracts(organizationId: string) {
  const params = new URLSearchParams({ organizationId });
  const response = await authFetch(
    `${API}/restaurant/contract-meals/contracts?${params.toString()}`,
    { cache: "no-store" },
  );
  return readApiResponse<RestaurantMealContract[]>(response);
}

export type RestaurantDailyMealCounts = {
  date: string;
  totalEating: number;
  companies: {
    companyId: string;
    companyName: string;
    eating: number;
    notEating: number;
  }[];
};

export async function getRestaurantDailyMealCounts(
  organizationId: string,
  date: string,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ organizationId, date });
  const response = await authFetch(
    `${API}/restaurant/contract-meals/daily-counts?${params.toString()}`,
    { cache: "no-store", signal },
  );
  return readApiResponse<RestaurantDailyMealCounts>(response);
}

export async function getRestaurantMealContractOptions(branchId: string) {
  const params = new URLSearchParams({ branchId });
  const response = await authFetch(
    `${API}/restaurant/contract-meals/options?${params.toString()}`,
    { cache: "no-store" },
  );
  return readApiResponse<RestaurantMealContractOption[]>(response);
}

export async function createRestaurantMealContract(input: {
  organizationId: string;
  customerOrganization: string;
  customerRegisterNo?: string;
  startDate: string;
  endDate: string;
  pin: string;
  note?: string;
}) {
  const response = await authFetch(
    `${API}/restaurant/contract-meals/contracts`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return readApiResponse<RestaurantMealContract>(response);
}

export async function updateRestaurantMealContract(input: {
  id: string;
  customerOrganization?: string;
  customerRegisterNo?: string | null;
  startDate?: string;
  endDate?: string;
  status?: "ACTIVE" | "INACTIVE";
  pin?: string;
  note?: string | null;
}) {
  const { id, ...body } = input;
  const response = await authFetch(
    `${API}/restaurant/contract-meals/contracts/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
    },
  );
  return readApiResponse<RestaurantMealContract>(response);
}

export async function verifyRestaurantMealContract(input: {
  branchId: string;
  contractId: string;
  pin: string;
}) {
  const response = await authFetch(`${API}/restaurant/contract-meals/verify`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return readApiResponse<RestaurantMealVerification>(response);
}

export async function checkoutRestaurantContractMeal(input: {
  branchId: string;
  shiftId: string;
  ticketId: string;
  clientRequestId: string;
  contractId: string;
  pin: string;
  note?: string;
}) {
  const response = await authFetch(
    `${API}/restaurant/contract-meals/checkout`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return readApiResponse<RestaurantMealCheckoutResult>(response);
}

export async function getRestaurantMealReport(input: {
  organizationId: string;
  from: string;
  to: string;
  contractId?: string;
}) {
  const params = new URLSearchParams({
    organizationId: input.organizationId,
    from: input.from,
    to: input.to,
  });
  if (input.contractId) params.set("contractId", input.contractId);
  const response = await authFetch(
    `${API}/restaurant/contract-meals/report?${params.toString()}`,
    { cache: "no-store" },
  );
  return readApiResponse<RestaurantMealReport>(response);
}

export interface CreateRestaurantCreditCustomerInput {
  borrowerUserId: string;
  organizationId: string;
  targetType: "CUSTOMER";
  borrowerName: string;
  borrowerPhone: string;
  borrowerEmail?: string;
  borrowerAddress?: string;
  workplace?: string;
  department?: string;
  jobTitle?: string;
}

export async function createRestaurantCreditCustomer(input: CreateRestaurantCreditCustomerInput) {
  const response = await authFetch(`${API}/pos/credit-customers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const payload = await readApiResponse<{ customer: PosCreditBorrower }>(response);
  return payload.customer;
}

export async function getRestaurantCreditCustomers(
  organizationId: string,
  options?: { search?: string; limit?: number },
) {
  const params = new URLSearchParams({
    organizationId,
    limit: String(options?.limit ?? 100),
  });
  const search = options?.search?.trim();
  if (search) {
    params.set("search", search);
  }
  const response = await authFetch(
    `${API}/pos/credit-customers?${params.toString()}`,
    { cache: "no-store" },
  );
  const payload = await readApiResponse<{ customers?: PosCreditBorrower[] }>(
    response,
  );
  return Array.isArray(payload.customers) ? payload.customers : [];
}

export async function getRestaurantCreditSales(
  organizationId: string,
  options?: { branchId?: string; limit?: number },
) {
  const params = new URLSearchParams({
    organizationId,
    limit: String(options?.limit ?? 100),
  });
  if (options?.branchId) {
    params.set("branchId", options.branchId);
  }
  const response = await authFetch(
    `${API}/pos/credit-sales?${params.toString()}`,
    { cache: "no-store" },
  );
  const payload = await readApiResponse<{ credits?: RestaurantCreditSale[] }>(
    response,
  );
  return Array.isArray(payload.credits) ? payload.credits : [];
}

export async function getRestaurantSalesHistory(
  organizationId: string,
  options: {
    branchId?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({
    organizationId,
    page: String(options.page ?? 1),
    limit: String(options.limit ?? 8),
  });
  if (options.branchId) params.set("branchId", options.branchId);
  if (options.from) params.set("from", options.from);
  if (options.to) params.set("to", options.to);

  const response = await authFetch(
    `${API}/pos/sales/history?${params.toString()}`,
    { cache: "no-store", signal },
  );
  return readApiResponse<RestaurantSalesHistoryResponse>(response);
}

export async function voidRestaurantSale(saleId: string, reason: string) {
  const response = await authFetch(
    `${API}/pos/sales/${encodeURIComponent(saleId)}/void`,
    {
      method: "POST",
      body: JSON.stringify({ reason }),
    },
  );
  return readApiResponse<{ ok: boolean; message: string }>(response);
}

export type MenuProductAction = "pause" | "resume" | "remove";

export async function changeRestaurantMenuProduct(
  productId: string,
  action: MenuProductAction,
) {
  const url = `${API}/products/${encodeURIComponent(productId)}`;
  if (action === "remove") {
    const response = await authFetch(url, { method: "DELETE" });
    await readApiResponse<{ message: string }>(response);
    return;
  }
  const response = await authFetch(`${url}/availability`, {
    method: "PATCH",
    body: JSON.stringify({ isActive: action === "resume" }),
  });
  await readApiResponse<{ id: string; isActive: boolean }>(response);
}

export async function enableRestaurantMenuProduct(input: {
  productId: string;
  menuCategory: NonNullable<RestaurantPosProduct["menuCategory"]>;
  kitchenStation: NonNullable<RestaurantPosProduct["kitchenStation"]>;
  preparationMinutes: number;
  classificationCode: string;
}) {
  const response = await authFetch(
    `${API}/products/${encodeURIComponent(input.productId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        isRestaurantMenuItem: true,
        menuCategory: input.menuCategory,
        kitchenStation: input.kitchenStation,
        preparationMinutes: input.preparationMinutes,
        classificationCode: input.classificationCode,
      }),
    },
  );
  return readApiResponse<{ id: string }>(response);
}

export async function createRestaurantMenuProduct(input: {
  organizationId: string;
  name: string;
  price: number;
  stock: number;
  menuCategory: NonNullable<RestaurantPosProduct["menuCategory"]>;
  kitchenStation: NonNullable<RestaurantPosProduct["kitchenStation"]>;
  preparationMinutes: number;
  classificationCode: string;
}) {
  const response = await authFetch(`${API}/products`, {
    method: "POST",
    body: JSON.stringify({
      organizationId: input.organizationId,
      name: input.name,
      unit: "порц",
      price: input.price,
      stock: input.stock,
      supplyType: "IN_STOCK",
      isRestaurantMenuItem: true,
      menuCategory: input.menuCategory,
      kitchenStation: input.kitchenStation,
      preparationMinutes: input.preparationMinutes,
      taxType: "VAT_ABLE",
      cityTaxRate: 0,
      classificationCode: input.classificationCode,
      images: [],
    }),
  });
  return readApiResponse<{ id: string }>(response);
}

export type RestaurantDeliveryOrder = {
  id: string;
  ticketNo: string;
  openedAt: string;
  deliveryAddress: string;
  deliveryPhone: string | null;
  total: number;
  items: Array<{ name: string; qty: number }>;
  kitchenTickets: Array<{ status: KitchenTicketStatus }>;
};

export async function getRestaurantDeliveryOrders(branchId: string, signal: AbortSignal) {
  const params = new URLSearchParams({ branchId });
  const response = await authFetch(`${API}/restaurant/pos/delivery-orders?${params}`, {
    cache: "no-store", signal,
  });
  return readApiResponse<RestaurantDeliveryOrder[]>(response);
}

export type RestaurantDeliveryQr = {
  branchId: string;
  branchName: string;
  organizationName: string;
  qrToken: string;
  menuPath: string;
};

export async function getRestaurantDeliveryQr(branchId: string, signal: AbortSignal) {
  const response = await authFetch(
    `${API}/restaurant/pos/branches/${encodeURIComponent(branchId)}/delivery-qr`,
    { method: "POST", signal },
  );
  return readApiResponse<RestaurantDeliveryQr>(response);
}

export async function getRestaurantDiningTables(branchId: string) {
  const params = new URLSearchParams({ branchId });
  const response = await authFetch(
    `${API}/restaurant/pos/tables?${params.toString()}`,
    { cache: "no-store" },
  );
  return readApiResponse<RestaurantDiningTable[]>(response);
}

export async function bootstrapRestaurantDiningTables(branchId: string) {
  const response = await authFetch(`${API}/restaurant/pos/tables/bootstrap`, {
    method: "POST",
    body: JSON.stringify({ branchId }),
  });
  return readApiResponse<{ ok: true }>(response);
}

export async function createRestaurantDiningTable(input: {
  branchId: string;
  label: string;
  code?: string;
  zone?: string;
  seats: number;
}) {
  const response = await authFetch(`${API}/restaurant/pos/tables`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return readApiResponse<RestaurantDiningTable>(response);
}

export async function removeRestaurantDiningTable(input: {
  branchId: string;
  tableId: string;
}) {
  const response = await authFetch(
    `${API}/restaurant/pos/tables/${encodeURIComponent(input.tableId)}`,
    { method: "DELETE", body: JSON.stringify({ branchId: input.branchId }) },
  );
  return readApiResponse<{ ok: true }>(response);
}

export async function ensureRestaurantTableQrToken(input: {
  branchId: string;
  tableId: string;
}, signal?: AbortSignal) {
  const response = await authFetch(
    `${API}/restaurant/pos/tables/${encodeURIComponent(input.tableId)}/qr-token`,
    {
      method: "POST",
      signal,
      body: JSON.stringify({ branchId: input.branchId }),
    },
  );
  return readApiResponse<{
    id: string;
    code: string;
    label: string;
    qrToken: string;
  }>(response);
}

export async function getPublicRestaurantMenu(token: string) {
  const response = await fetch(
    `${API}/restaurant/menu/${encodeURIComponent(token)}`,
    { cache: "no-store" },
  );
  return readApiResponse<RestaurantPublicMenu>(response);
}

export async function createPublicRestaurantOrder(
  token: string,
  input: {
    note?: string;
    lines: Array<{ productId: string; qty: number; note?: string; applyDiscount?: boolean; discountPercent?: number }>;
  },
) {
  const response = await fetch(
    `${API}/restaurant/menu/${encodeURIComponent(token)}/orders`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return readApiResponse<{ ticket: RestaurantTicket; message: string }>(
    response,
  );
}

export type RestaurantPublicQPayDeepLink = {
  name?: string;
  description?: string;
  logo?: string;
  link: string;
};

export type RestaurantPublicQPayInvoice = {
  orderMode: RestaurantQrOrderMode;
  invoiceId: string;
  providerInvoiceId: string;
  amount: number;
  qrText: string;
  qrImage: string;
  deepLinks: RestaurantPublicQPayDeepLink[];
  status: "PENDING" | "PAID" | "EXPIRED";
  expiresAt: string;
  createdAt: string;
};

export type RestaurantPublicQPayStatus = RestaurantPublicQPayInvoice & {
  paidAt: string | null;
  ticket: RestaurantTicket | null;
  receiptNo: string | null;
  ebarimtPending: boolean;
  ebarimt: { qrData: string; lottery: string | null } | null;
  message: string;
};

export async function createPublicRestaurantQPayInvoice(
  token: string,
  input: {
    orderMode?: RestaurantQrOrderMode;
    deliveryAddress?: string;
    deliveryPhone?: string;
    note?: string;
    lines: Array<{ productId: string; qty: number; note?: string; applyDiscount?: boolean; discountPercent?: number }>;
  },
) {
  const response = await fetch(
    `${API}/restaurant/menu/${encodeURIComponent(token)}/qpay/invoice`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return readApiResponse<RestaurantPublicQPayInvoice>(response);
}

export async function cancelPublicRestaurantQPayInvoice(token: string, invoiceId: string) {
  const response = await fetch(
    `${API}/restaurant/menu/${encodeURIComponent(token)}/qpay/${encodeURIComponent(invoiceId)}/cancel`,
    { method: "POST" },
  );
  return readApiResponse<{ cancelled: true }>(response);
}

export async function getPublicRestaurantQPayStatus(
  token: string,
  invoiceId: string,
) {
  const response = await fetch(
    `${API}/restaurant/menu/${encodeURIComponent(token)}/qpay/status/${encodeURIComponent(invoiceId)}`,
    { cache: "no-store" },
  );
  return readApiResponse<RestaurantPublicQPayStatus>(response);
}

export async function saveRestaurantTicket(input: {
  branchId: string;
  shiftId: string;
  tableId?: string;
  ticketId?: string;
  source?: "SELF_SERVICE";
  employeePricing?: { customerId: string; unitPrices: Record<string, number>; discountPercent: number | null };
  orderMode: "DINE_IN" | "TO_GO" | "DELIVERY";
  note?: string;
  lines: Array<{ productId: string; qty: number; note?: string; applyDiscount?: boolean; discountPercent?: number }>;
}) {
  const response = await authFetch(`${API}/restaurant/pos/tickets`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  const ticket = await readApiResponse<RestaurantTicket | null>(response);
  if (input.employeePricing && !ticket?.employeePriceQuoteId) {
    throw new Error("Ажилтны үнэ баталгаажаагүй байна. Төлбөрөө дахин шалгана уу.");
  }
  return ticket;
}

export async function sendRestaurantTicketToKitchen(ticketId: string) {
  const response = await authFetch(
    `${API}/restaurant/pos/tickets/${encodeURIComponent(ticketId)}/send-kitchen`,
    { method: "POST" },
  );
  return readApiResponse<{
    ticket: RestaurantTicket;
    kitchenTicket: {
      id: string;
      kitchenTicketNo: string;
      status: string;
      sentAt: string;
    };
    kitchenTickets: Array<{
      id: string;
      kitchenTicketNo: string;
      status: string;
      sentAt: string;
    }>;
  }>(response);
}

export async function cancelRestaurantTicketItem(input: {
  branchId: string;
  ticketId: string;
  itemId: string;
}) {
  const response = await authFetch(
    `${API}/restaurant/pos/tickets/${encodeURIComponent(input.ticketId)}/items/${encodeURIComponent(input.itemId)}/cancel`,
    {
      method: "POST",
      body: JSON.stringify({ branchId: input.branchId }),
    },
  );
  return readApiResponse<RestaurantTicket | null>(response);
}

export async function getRestaurantKitchenBranches() {
  const response = await authFetch(`${API}/restaurant/pos/kitchen-branches`, {
    cache: "no-store",
  });
  return readApiResponse<RestaurantKitchenBranch[]>(response);
}

export async function getRestaurantKitchenTickets(branchId: string) {
  const params = new URLSearchParams({ branchId });
  const response = await authFetch(
    `${API}/restaurant/pos/kitchen-tickets?${params.toString()}`,
    { cache: "no-store" },
  );
  return readApiResponse<RestaurantKitchenTicket[]>(response);
}

export async function updateRestaurantKitchenTicketStatus(input: {
  branchId: string;
  kitchenTicketId: string;
  status: "PREPARING" | "READY" | "SERVED";
}) {
  const response = await authFetch(
    `${API}/restaurant/pos/kitchen-tickets/${encodeURIComponent(input.kitchenTicketId)}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({
        branchId: input.branchId,
        status: input.status,
      }),
    },
  );
  return readApiResponse<RestaurantKitchenTicket>(response);
}

export async function clearRestaurantDiningTable(input: {
  branchId: string;
  tableId: string;
  forceCancel?: boolean;
}) {
  const response = await authFetch(
    `${API}/restaurant/pos/tables/${encodeURIComponent(input.tableId)}/clear`,
    {
      method: "POST",
      body: JSON.stringify({
        branchId: input.branchId,
        forceCancel: Boolean(input.forceCancel),
      }),
    },
  );
  return readApiResponse<RestaurantDiningTable>(response);
}

export async function createRestaurantQPayInvoice(input: {
  amount: number;
  registerId: string;
  organizationId: string;
}) {
  const response = await authFetch(`${API}/pos/payments/qpay/invoice`, {
    method: "POST",
    body: JSON.stringify({
      amount: input.amount,
      registerId: input.registerId,
      organizationId: input.organizationId,
    }),
  });
  return readApiResponse<RestaurantPosQPayInvoice>(response);
}

export async function cancelRestaurantQPayInvoice(invoiceId: string) {
  const response = await authFetch(`${API}/pos/payments/qpay/cancel`, {
    method: "POST",
    body: JSON.stringify({ invoiceId }),
  });
  return readApiResponse<RestaurantPosQPayInvoice>(response);
}

export async function getRestaurantQPayInvoiceStatus(
  invoiceId: string,
  options?: { refreshProvider?: boolean },
) {
  const query = options?.refreshProvider ? "?refresh=1" : "";
  const response = await authFetch(
    `${API}/pos/payments/qpay/status/${encodeURIComponent(invoiceId)}${query}`,
    { cache: "no-store" },
  );
  return readApiResponse<RestaurantPosQPayInvoice>(response);
}

async function createRestaurantSale(input: CreateRestaurantSalePayload) {
  const response = await authFetch(`${API}/pos/sales`, {
    method: "POST",
    body: JSON.stringify({
      ...(input.source ? { source: input.source } : {}),
      shiftId: input.shiftId,
      branchId: input.branchId,
      registerId: input.registerId,
      organizationId: input.organizationId,
      restaurantTicketId: input.restaurantTicketId,
      clientSaleId: input.clientSaleId,
      paymentMethod: input.paymentMethod,
      paymentBreakdown: [
        {
          method: input.paymentMethod,
          amount: input.total,
          ...(input.cardAttemptId ? { attemptId: input.cardAttemptId } : {}),
          ...(input.cardTransactionId
            ? { transactionId: input.cardTransactionId }
            : {}),
          ...(input.qpayInvoiceId ? { invoiceId: input.qpayInvoiceId } : {}),
          ...(input.credit ? { credit: input.credit } : {}),
        },
      ],
      loyalty: { mode: "NONE" },
      lines: input.lines,
      packagingFee: input.packagingFee || 0,
      ...(input.employeePriceQuoteId
        ? { employeePriceQuoteId: input.employeePriceQuoteId }
        : input.regularCustomerPhone
        ? { regularCustomerPhone: input.regularCustomerPhone }
        : {}),
      note: input.note,
    }),
  });
  return readApiResponse<PosReceipt>(response);
}

export async function createRestaurantCashSale(
  input: CreateRestaurantCashSalePayload,
) {
  return createRestaurantSale({ ...input, paymentMethod: "CASH" });
}

export async function createRestaurantCardSale(
  input: CreateRestaurantCashSalePayload & {
    cardAttemptId: string;
    cardTransactionId?: string | null;
  },
) {
  return createRestaurantSale({
    ...input,
    paymentMethod: "CARD",
    cardAttemptId: input.cardAttemptId,
    cardTransactionId: input.cardTransactionId || undefined,
  });
}

export async function createRestaurantQPaySale(
  input: CreateRestaurantCashSalePayload & { qpayInvoiceId: string },
) {
  return createRestaurantSale({
    ...input,
    paymentMethod: "QPAY",
    qpayInvoiceId: input.qpayInvoiceId,
  });
}

export async function createRestaurantCreditSale(
  input: CreateRestaurantCashSalePayload & { credit: SaleCreditPaymentMeta },
) {
  return createRestaurantSale({
    ...input,
    paymentMethod: "CREDIT",
    credit: input.credit,
  });
}

type PayRestaurantCreditSaleInput =
  | {
      creditSaleId: string;
      amount: number;
      paymentMethod: "CASH";
      shiftId: string;
      note?: string;
    }
  | {
      creditSaleId: string;
      amount: number;
      paymentMethod: "QPAY";
      qpayInvoiceId: string;
      note?: string;
    }
  | {
      creditSaleId: string;
      amount: number;
      paymentMethod: "CARD";
      cardAttemptId: string;
      note?: string;
    };

export async function payRestaurantCreditSale(
  input: PayRestaurantCreditSaleInput,
) {
  const response = await authFetch(
    `${API}/pos/credit-sales/${encodeURIComponent(input.creditSaleId)}/pay`,
    {
      method: "POST",
      body: JSON.stringify({
        amount: input.amount,
        paymentMethod: input.paymentMethod,
        ...("shiftId" in input ? { shiftId: input.shiftId } : {}),
        ...("qpayInvoiceId" in input
          ? { qpayInvoiceId: input.qpayInvoiceId }
          : {}),
        ...("cardAttemptId" in input
          ? { cardAttemptId: input.cardAttemptId }
          : {}),
        note: input.note,
      }),
    },
  );
  return readApiResponse<{ credit: RestaurantCreditSale }>(response);
}

type PayRestaurantCreditSalesBulkInput =
  | {
      creditSaleIds: string[];
      amount: number;
      paymentMethod: "CASH";
      shiftId: string;
      note?: string;
    }
  | {
      creditSaleIds: string[];
      amount: number;
      paymentMethod: "QPAY";
      qpayInvoiceId: string;
      note?: string;
    }
  | {
      creditSaleIds: string[];
      amount: number;
      paymentMethod: "CARD";
      cardAttemptId: string;
      note?: string;
    };

export async function payRestaurantCreditSalesBulk(
  input: PayRestaurantCreditSalesBulkInput,
) {
  const response = await authFetch(`${API}/pos/credit-sales/pay-bulk`, {
    method: "POST",
    body: JSON.stringify({
      creditSaleIds: input.creditSaleIds,
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      ...("shiftId" in input ? { shiftId: input.shiftId } : {}),
      ...("qpayInvoiceId" in input
        ? { qpayInvoiceId: input.qpayInvoiceId }
        : {}),
      ...("cardAttemptId" in input
        ? { cardAttemptId: input.cardAttemptId }
        : {}),
      note: input.note,
    }),
  });
  return readApiResponse<{
    credits: RestaurantCreditSale[];
    paidAmount: number;
  }>(response);
}

export async function emailPublicRestaurantReceipt(token: string, invoiceId: string, email: string) {
  const response = await fetch(
    `${API}/restaurant/menu/${encodeURIComponent(token)}/qpay/receipt/${encodeURIComponent(invoiceId)}/email`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) },
  );
  return readApiResponse<{ message: string }>(response);
}
