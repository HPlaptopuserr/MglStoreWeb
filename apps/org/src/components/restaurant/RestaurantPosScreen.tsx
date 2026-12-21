"use client";
import { useRestaurantQrFiscalReceipts } from "@/hooks/useRestaurantQrFiscalReceipts";
import { formatPaymentBranding } from "@mgl/ui";

import Link from "next/link";
import workspaceStyles from "./RestaurantWorkspace.module.css";
import { RestaurantManagementMenu } from "./RestaurantManagementMenu";
import { RestaurantMenuCard } from "./RestaurantMenuCard";
import { RestaurantNotice } from "@/components/feedback/RestaurantNotice";
import { useRegisteredCreditBorrower } from "@/hooks/useRegisteredCreditBorrower";
import { verifiedCreditBorrower } from "@/lib/registered-credit-borrower-state";
import { RegisteredCreditUserLookup } from "./RegisteredCreditUserLookup";
import { RestaurantBorrowerDialog } from "./RestaurantBorrowerDialog";
import { RestaurantEmployeeDiscount } from "./RestaurantEmployeeDiscount";
import { employeePricesChanged, employeePricingSelection, restaurantCartTotals, restaurantLinePrice } from "@/lib/restaurant-employee-pricing";
import { RestaurantDialog } from "./RestaurantDialog";
import { RestaurantPaymentDialog } from "./RestaurantPaymentDialog";
import { RestaurantCartItem } from "./RestaurantCartItem";
import { RestaurantKitchenProgress } from "./RestaurantKitchenProgress";
import { ProductImage } from "./ProductImage";
import { TestReceiptPrintButton } from "./TestReceiptPrintButton";
import {
  ProductImageFeedbackProvider,
  ProductImageNotice,
} from "./ProductImageFeedback";

import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isCashierOnlyMember, MINU_CARD_WAIT_MS, waitForMinuCardPayment, withCardPaymentDeadline } from "@mgl/types";
import { QrGenerator } from "@mgl/ui";
import {
  ArrowLeft,
  Banknote,
  Building2,
  ChefHat,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  HandCoins,
  LayoutGrid,
  Loader2,
  Plus,
  Pencil,
  Printer,
  QrCode,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
  UserRound,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { useOrg } from "@/components/org/OrgContext";
import {
  bootstrapRestaurantDiningTables,
  cancelRestaurantTicketItem,
  chargeRestaurantClientBridge,
  clearRestaurantDiningTable,
  closeRestaurantPosShift,
  connectRestaurantCardTerminal,
  createRestaurantCardAttempt,
  createRestaurantCardSale,
  createRestaurantCashSale,
  createRestaurantCreditSale,
  createRestaurantMenuProduct,
  createRestaurantDiningTable,
  removeRestaurantDiningTable,
  createRestaurantQPayInvoice,
  createRestaurantQPaySale,
  enableRestaurantMenuProduct,
  getCurrentRestaurantPosShift,
  getDeferredRestaurantCards,
  releaseRestaurantCardTerminal,
  getRestaurantCardAttemptStatus,
  getRestaurantCashDrawerSummary,
  getRestaurantCreditCustomers,
  getRestaurantCreditSales,
  getRestaurantQPayInvoiceStatus,
  getRestaurantDiningTables,
  getRestaurantMenuCategories,
  getRestaurantMenuClassificationCode,
  getRestaurantPosProducts,
  getRestaurantPosRegisters,
  getRestaurantSalesHistory,
  getRestaurantShiftHistory,
  lookupCafeRegularCustomer,
  ensureRestaurantTableQrToken,
  openRestaurantPosShift,
  payRestaurantCreditSale,
  payRestaurantCreditSalesBulk,
  saveRestaurantTicket,
  sendRestaurantTicketToKitchen,
  submitRestaurantClientBridgeResult,
  voidRestaurantSale,
  type RestaurantDiningTable,
  type CafeRegularCustomer,
  type RestaurantCreditSale,
  type RestaurantMenuCategory,
  type RestaurantPosQPayInvoice,
  type RestaurantPosProduct,
  type RestaurantPosRegister,
  type RestaurantSalesHistoryItem,
  type RestaurantTicket,
} from "@/lib/restaurant-pos-api";
import {
  RESTAURANT_CUSTOMER_DISPLAY_CHANNEL,
  RESTAURANT_CUSTOMER_DISPLAY_STORAGE_KEY,
  type RestaurantCustomerDisplayPayload,
  type RestaurantCustomerDisplaySuccess,
} from "./customer-display";
import { calculateRestaurantSelectedUnitDiscount, hasEmployeePricing } from "@mgl/types";
import type {
  CardAttempt,
  CashDenominationCount,
  CashDrawerSummary,
  MinuTerminalBlock,
  PosCreditBorrower,
  PosReceipt,
  PosShift,
  PosShiftHistoryItem,
  SaleCreditPaymentMeta,
  SalePaymentLine,
} from "@mgl/types";
import {
  attachEbarimtReceipt,
  issueLocalEbarimtReceipt,
  mapEbarimtPayload,
  sendLocalEbarimtData,
  type AttachEbarimtPayload,
  type EbarimtBuyer,
  type EbarimtTinLookupResult,
  lookupEbarimtTin,
} from "@/lib/ebarimt";
import { formatRestaurantOrderNumber } from "@/lib/restaurant-order-number";
import { printThermalPosReceipt } from "@/lib/thermal-receipt-printing";

type OrderMode = "DINE_IN" | "TO_GO" | "DELIVERY";
type MenuCategory = string;
type MenuCategoryFilter = "all" | MenuCategory;
type DishTone = "coral" | "amber" | "mint" | "lime" | "orange" | "sky";
type TableStatus = "FREE" | "OPEN" | "KITCHEN" | "READY" | "PAID" | "RESERVED";
type PaymentMethod = "CASH" | "CARD" | "QPAY" | "CREDIT";
type RestaurantKitchenStation = NonNullable<
  RestaurantPosProduct["kitchenStation"]
>;
type ProductManagerMode = "existing" | "new";

type MenuItem = {
  id: string;
  name: string;
  category: MenuCategory;
  price: number;
  available: number;
  taxRate: number;
  discountEligible: boolean;
  tone: DishTone;
  imageUrl?: string;
};

type TicketLine = {
  applyDiscount: boolean;
  discountPercent: number;
  id: string;
  ticketItemId?: string;
  name: string;
  price: number;
  qty: number;
  sentQty: number;
  note: string;
  available: number;
  taxRate: number;
  discountEligible: boolean;
  tone: DishTone;
  imageUrl?: string;
};

type SaleLinePayload = {
  productId: string;
  qty: number;
  unitPrice: number;
  discountAmount: number;
  taxRate: number;
};

type PendingQPayCheckout = {
  invoice: RestaurantPosQPayInvoice;
  ticket: RestaurantTicket;
  amount: number;
  note: string;
  lines: SaleLinePayload[];
  orderMode: OrderMode;
  tableLabel: string;
  ebarimtBuyer: EbarimtBuyer;
  discountProfile: CafeRegularCustomer | null;
};

type PaidReceiptContext = {
  orderMode: OrderMode;
  tableLabel: string;
  ticketNo: string;
};

type CardPaymentRun = {
  abortController: AbortController;
  cancelled: boolean;
};

type PendingCreditQPayRepayment = {
  credit: RestaurantCreditSale;
  credits: RestaurantCreditSale[];
  invoice: RestaurantPosQPayInvoice;
  amount: number;
  note: string;
};

type RestaurantCreditSaleGroup = {
  key: string;
  borrowerName: string;
  borrowerPhone: string | null;
  employeeName: string | null;
  borrowerId: string;
  credits: RestaurantCreditSale[];
  totalDue: number;
  totalLines: number;
  overdue: boolean;
  createdAt: string;
  dueDate: string | null;
};

type DiningTable = {
  id: string;
  label: string;
  qrToken: string | null;
  zone: string;
  seats: number;
  status: TableStatus;
  total: number;
  currentTicket: RestaurantTicket | null;
  currentTickets: RestaurantTicket[];
};

const restaurantKitchenStations: Array<{
  value: RestaurantKitchenStation;
  label: string;
}> = [
  { value: "HOT_KITCHEN", label: "Халуун гал тогоо" },
  { value: "COLD_KITCHEN", label: "Хүйтэн гал тогоо" },
  { value: "BAR", label: "Бар" },
];

const dishToneStyles: Record<DishTone, string> = {
  coral: "from-rose-400 via-orange-300 to-emerald-300",
  amber: "from-amber-300 via-orange-500 to-stone-800",
  mint: "from-emerald-200 via-lime-200 to-orange-300",
  lime: "from-lime-300 via-emerald-500 to-yellow-200",
  orange: "from-orange-300 via-amber-600 to-emerald-400",
  sky: "from-sky-300 via-fuchsia-300 to-rose-300",
};

const tableStatusCopy: Record<TableStatus, string> = {
  FREE: "Сул",
  OPEN: "Нээлттэй",
  KITCHEN: "Гал тогоонд",
  READY: "Бэлэн",
  PAID: "Төлсөн",
  RESERVED: "Захиалсан",
};

const tableStatusStyles: Record<TableStatus, string> = {
  FREE: "border-[#3d484f] bg-[#122131] text-[#d4e4fa]",
  OPEN: "border-[#00c2ff]/70 bg-[#00c2ff]/15 text-[#92d9ff]",
  KITCHEN: "border-amber-300/70 bg-amber-300/10 text-amber-200",
  READY: "border-emerald-300/70 bg-emerald-300/10 text-emerald-200",
  PAID: "border-emerald-300/70 bg-emerald-300/10 text-emerald-200",
  RESERVED: "border-rose-300/70 bg-rose-300/10 text-rose-200",
};

const orderModeCopy: Record<OrderMode, string> = {
  DINE_IN: "Зааланд",
  TO_GO: "Авч явах",
  DELIVERY: "Хүргэлт",
};

const paymentOptions = [
  {
    value: "CASH",
    label: "Бэлэн",
    action: "Бэлэн төлбөр авах",
    icon: Banknote,
    enabled: true,
  },
  {
    value: "CARD",
    label: "Карт",
    action: "Картын төлбөр авах",
    icon: CreditCard,
    enabled: true,
  },
  {
    value: "QPAY",
    label: "Minu",
    action: "Minu нэхэмжлэх үүсгэх",
    icon: QrCode,
    enabled: true,
  },
  {
    value: "CREDIT",
    label: "Зээл",
    action: "Зээлээр бүртгэх",
    icon: HandCoins,
    enabled: true,
  },
] satisfies Array<{
  value: PaymentMethod;
  label: string;
  action: string;
  icon: typeof Banknote;
  enabled: boolean;
}>;

const moneyFormatter = new Intl.NumberFormat("mn-MN");
const roundMoney = (value: number) =>
  Math.round((Number(value) || 0) * 100) / 100;
const formatMoney = (value: number) => `${moneyFormatter.format(value)}₮`;
const CASH_DENOMINATIONS = [
  20000, 10000, 5000, 1000, 500, 100, 50, 20, 10,
] as const;

const buildCashCount = (
  counts: Record<number, number>,
): CashDenominationCount[] =>
  CASH_DENOMINATIONS.map((denomination) => {
    const count = Math.max(0, Math.floor(Number(counts[denomination]) || 0));
    return {
      denomination,
      count,
      total: denomination * count,
    };
  });

const sumCashCount = (counts: CashDenominationCount[]) =>
  roundMoney(counts.reduce((sum, item) => sum + item.total, 0));
const SHIFT_HISTORY_RANGE_OPTIONS = [
  { id: "7", label: "7 хоног", description: "Сүүлийн 7 хоног", days: 7 },
  { id: "14", label: "14 хоног", description: "Сүүлийн 14 хоног", days: 14 },
  { id: "30", label: "30 хоног", description: "Сүүлийн 30 хоног", days: 30 },
  {
    id: "100",
    label: "100 хаалт",
    description: "Сүүлийн 100 хаалт",
    days: null,
  },
] as const;
type ShiftHistoryRangeId = (typeof SHIFT_HISTORY_RANGE_OPTIONS)[number]["id"];

const getShiftHistoryRangeParams = (rangeId: ShiftHistoryRangeId) => {
  const option =
    SHIFT_HISTORY_RANGE_OPTIONS.find((item) => item.id === rangeId) ??
    SHIFT_HISTORY_RANGE_OPTIONS[0];
  if (!option.days) return { limit: 100 };

  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - option.days);
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    limit: 100,
  };
};
const SALES_HISTORY_RANGE_OPTIONS = [
  { id: "7", label: "7 хоног", description: "Сүүлийн 7 хоног", days: 7 },
  { id: "14", label: "14 хоног", description: "Сүүлийн 14 хоног", days: 14 },
  { id: "30", label: "30 хоног", description: "Сүүлийн 30 хоног", days: 30 },
  {
    id: "100",
    label: "100 баримт",
    description: "Сүүлийн 100 баримт",
    days: null,
  },
] as const;
type SalesHistoryRangeId = (typeof SALES_HISTORY_RANGE_OPTIONS)[number]["id"];

const getSalesHistoryRangeParams = (rangeId: SalesHistoryRangeId) => {
  const option =
    SALES_HISTORY_RANGE_OPTIONS.find((item) => item.id === rangeId) ??
    SALES_HISTORY_RANGE_OPTIONS[0];
  if (!option.days) return { limit: 100 };

  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - option.days);
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    limit: 100,
  };
};
const DEFAULT_ANDROID_PGW_BRIDGE_URL = "http://127.0.0.1:7420";
const LONG_RUNNING_CARD_PROVIDERS = new Set([
  "PUSH_ECR",
  "MINU_AGENT",
  "ANDROID_PGW",
]);
const terminalNeedsWaitingOverlay = (provider?: string | null) =>
  Boolean(provider && LONG_RUNNING_CARD_PROVIDERS.has(provider));
const getEffectiveCardProvider = (register?: RestaurantPosRegister | null) =>
  register?.cardProviderType ||
  (register?.minuAgentEnabled ? "MINU_AGENT" : null);
const cardTerminalSourceLabel = (source?: string | null) => {
  if (source === "ORG_REGISTER") return "Байгууллагын existing POS terminal";
  if (source === "CARD_TERMINAL_REQUEST") return "Батлагдсан terminal хүсэлт";
  if (source === "REGISTER") return "Энэ кассын terminal";
  return "Terminal тохируулаагүй";
};
const CREDIT_MONTHLY_INTEREST_RATE = 0.012;
const addCreditMonths = (date: Date, months: number) => {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months);
  return next;
};
const readCreditTermMonths = (value: string) => {
  const months = Math.floor(Number(value || 1));
  return Number.isFinite(months) ? Math.min(60, Math.max(1, months)) : 1;
};
const creditBorrowerSubtitle = (borrower: PosCreditBorrower) =>
  [
    borrower.borrowerPhone,
    borrower.employeeName ? `Ажилтан: ${borrower.employeeName}` : "",
    borrower.borrowerEmail,
  ]
    .filter(Boolean)
    .join(" · ") || "Дэлгэрэнгүй мэдээлэлгүй";
const getCreditSaleGroupKey = (credit: RestaurantCreditSale) =>
  (
    credit.customerId ||
    `${credit.targetType}:${credit.borrowerId || credit.borrowerPhone || credit.borrowerName}`
  ).toLowerCase();

const paymentMethodLabel = (method?: string | null) => {
  const normalized = String(method || "").toUpperCase();
  if (normalized === "QPAY" || normalized === "QR") return "Minu";
  if (normalized === "CARD") return "Карт";
  if (normalized === "CREDIT") return "Зээл";
  if (normalized === "MIXED") return "Холимог";
  return "Бэлэн";
};

const categoryTones: DishTone[] = [
  "amber",
  "orange",
  "sky",
  "coral",
  "lime",
  "mint",
];

const categoryTone = (category: string): DishTone => {
  const hash = [...category].reduce(
    (total, character) => total + character.charCodeAt(0),
    0,
  );
  return categoryTones[hash % categoryTones.length] || "amber";
};

const REGISTER_STORAGE_KEY = "org_restaurant_pos_register_id";

const createClientSaleId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `restaurant-${crypto.randomUUID()}`
    : `restaurant-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const mapDiningTable = (table: RestaurantDiningTable): DiningTable => ({
  id: table.id,
  label: table.label,
  qrToken: table.qrToken,
  zone: table.zone,
  seats: table.seats,
  status: table.status,
  total: table.total,
  currentTicket: table.currentTicket,
  currentTickets: table.currentTickets ?? (table.currentTicket ? [table.currentTicket] : []),
});

const EMPTY_DINING_TABLE: DiningTable = {
  id: "",
  label: "-",
  qrToken: null,
  zone: "",
  seats: 0,
  status: "FREE",
  total: 0,
  currentTicket: null,
  currentTickets: [],
};

const mapTicketLines = (
  ticket: RestaurantTicket | null,
  menuItems: MenuItem[],
): TicketLine[] =>
  ticket?.items.map((item) => {
    const menuItem = menuItems.find((product) => product.id === item.productId);
    return {
      id: item.productId,
      ticketItemId: item.id,
      name: item.name,
      price: item.price,
      qty: item.qty,
      sentQty: item.sentQty,
      applyDiscount: item.applyDiscount === true,
      discountPercent: item.discountPercent ?? 0,
      note: item.note,
      available: Math.max(item.qty, menuItem?.available ?? item.qty),
      taxRate: menuItem?.taxRate ?? 0,
      discountEligible:
        menuItem?.discountEligible ?? item.kitchenStation !== "BAR",
      tone: menuItem?.tone ?? "sky",
      imageUrl: menuItem?.imageUrl,
    };
  }) ?? [];

type RestaurantReceiptPrintContext = {
  organizationName: string;
  registerName: string;
  orderLabel: string;
  ticketNo: string;
  qrMarkup?: string;
};

const escapeReceiptHtml = (value: unknown) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const formatReceiptDate = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("mn-MN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
};

const mapSalesHistoryToReceipt = (
  sale: RestaurantSalesHistoryItem,
): PosReceipt => ({
  id: sale.id,
  receiptNo: sale.receiptNo,
  branchName: sale.branchName,
  cashierName: sale.cashierName,
  paymentMethod: sale.paymentMethod,
  status: sale.status,
  voidedAt: sale.voidedAt,
  ebarimt:
    sale.ebarimt && typeof sale.ebarimt === "object"
      ? (sale.ebarimt as PosReceipt["ebarimt"])
      : null,
  paymentBreakdown: [
    {
      method: sale.paymentMethod,
      amount: sale.grandTotal,
    },
  ],
  loyalty: null,
  credit: null,
  createdAt: sale.createdAt,
  lines: sale.lines.map((line) => ({
    productId: line.productId,
    name: line.productName,
    qty: line.qty,
    unitPrice: line.unitPrice,
    taxAmount: line.taxAmount,
    taxType: line.taxType as PosReceipt["lines"][number]["taxType"],
    taxRate: line.taxRate,
    cityTaxRate: line.cityTaxRate,
    cityTaxAmount: line.cityTaxAmount,
    classificationCode: line.classificationCode || undefined,
    taxProductCode: line.taxProductCode || null,
    measureUnit: line.measureUnit || undefined,
    lineTotal: line.lineTotal,
  })),
  subTotal: sale.subtotal,
  taxTotal: sale.taxTotal,
  discountTotal: sale.discountTotal,
  grandTotal: sale.grandTotal,
});

function printRestaurantReceipt(
  receipt: PosReceipt,
  context: RestaurantReceiptPrintContext,
) {
  return printThermalPosReceipt(receipt, {
    organizationName: context.organizationName,
    registerName: context.registerName,
    orderLabel: context.orderLabel,
    ticketNo: context.ticketNo,
    qrMarkup: context.qrMarkup || "",
    splitOrderAndEbarimt: false,
  });
}

export function RestaurantPosScreen() {
  return (
    <ProductImageFeedbackProvider>
      <RestaurantPosContent />
    </ProductImageFeedbackProvider>
  );
}

function RestaurantPosContent() {
  const { user, features } = useOrg();
  const cashierOnly = isCashierOnlyMember(user);
  const defaultMenuClassificationCode = getRestaurantMenuClassificationCode(
    features.selfServiceMode,
  );
  const [registers, setRegisters] = useState<RestaurantPosRegister[]>([]);
  const [selectedRegisterId, setSelectedRegisterId] = useState("");
  const [shift, setShift] = useState<PosShift | null>(null);
  const [setupLoading, setSetupLoading] = useState(true);
  const [setupError, setSetupError] = useState("");
  const [shiftSubmitting, setShiftSubmitting] = useState(false);
  const [showOpenShift, setShowOpenShift] = useState(false);
  const [showCloseShift, setShowCloseShift] = useState(false);
  const [openingCash, setOpeningCash] = useState("0");
  const [closingCash, setClosingCash] = useState("");
  const [cashCounts, setCashCounts] = useState<Record<number, number>>({});
  const [drawerSummary, setDrawerSummary] = useState<CashDrawerSummary | null>(
    null,
  );
  const drawerRequestId = useRef(0);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState("");
  const [shiftNote, setShiftNote] = useState("");
  const [showShiftHistory, setShowShiftHistory] = useState(false);
  const [shiftHistory, setShiftHistory] = useState<PosShiftHistoryItem[]>([]);
  const [shiftHistoryLoading, setShiftHistoryLoading] = useState(false);
  const [shiftHistoryError, setShiftHistoryError] = useState("");
  const [shiftHistoryRange, setShiftHistoryRange] =
    useState<ShiftHistoryRangeId>("7");
  const [selectedShiftHistoryId, setSelectedShiftHistoryId] = useState("");
  const [activeCategory, setActiveCategory] =
    useState<MenuCategoryFilter>("all");
  const [query, setQuery] = useState("");
  const [orderMode, setOrderMode] = useState<OrderMode>("DINE_IN");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [ebarimtBuyerMode, setEbarimtBuyerMode] = useState<"B2C" | "B2B">(
    "B2C",
  );
  const [companyRegNo, setCompanyRegNo] = useState("");
  const [companyLookup, setCompanyLookup] =
    useState<EbarimtTinLookupResult | null>(null);
  const [companyLookupLoading, setCompanyLookupLoading] = useState(false);
  const [companyLookupError, setCompanyLookupError] = useState("");
  const [employeePhone, setEmployeePhone] = useState("");
  const [employeeDiscount, setEmployeeDiscount] =
    useState<CafeRegularCustomer | null>(null);
  const [employeeDiscountLoading, setEmployeeDiscountLoading] = useState(false);
  const [employeeDiscountError, setEmployeeDiscountError] = useState("");
  const [diningTables, setDiningTables] = useState<DiningTable[]>([]);
  const [selectedTableId, setSelectedTableId] = useState("");
  const [selectedTicketId, setSelectedTicketId] = useState("");
  const [tablesLoading, setTablesLoading] = useState(false);
  const [tablesError, setTablesError] = useState("");
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [menuCategories, setMenuCategories] = useState<
    RestaurantMenuCategory[]
  >([]);
  const [menuLoading, setMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState("");
  const [productManagerOpen, setProductManagerOpen] = useState(false);
  const [productManagerMode, setProductManagerMode] =
    useState<ProductManagerMode>("new");
  const [catalogProducts, setCatalogProducts] = useState<
    RestaurantPosProduct[]
  >([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [productManagerSaving, setProductManagerSaving] = useState(false);
  const [productSearch, setProductSearch] = useState("");
  const [menuProductCategory, setMenuProductCategory] = useState<string>("HOT");
  const [menuProductStation, setMenuProductStation] =
    useState<RestaurantKitchenStation>("HOT_KITCHEN");
  const [menuProductPreparationMinutes, setMenuProductPreparationMinutes] =
    useState("15");
  const [newProductName, setNewProductName] = useState("");
  const [newProductPrice, setNewProductPrice] = useState("");
  const [newProductStock, setNewProductStock] = useState("100");
  const [ticketLines, setTicketLines] = useState<TicketLine[]>([]);
  const [ticketSaving, setTicketSaving] = useState(false);
  const [kitchenSubmitting, setKitchenSubmitting] = useState(false);
  const [cancellingLineId, setCancellingLineId] = useState("");
  const [checkoutSubmitting, setCheckoutSubmitting] = useState(false);
  const [clearSubmitting, setClearSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");
  const [qpayCheckout, setQpayCheckout] = useState<PendingQPayCheckout | null>(
    null,
  );
  const [qpayChecking, setQpayChecking] = useState(false);
  const [qpayFinalizing, setQpayFinalizing] = useState(false);
  const [qpayMessage, setQpayMessage] = useState("");
  const [cardProcessing, setCardProcessing] = useState(false);
  const [cardMessage, setCardMessage] = useState("");
  const [cardBlockState, setCardBlockState] = useState<{ registerId: string; block: MinuTerminalBlock | null } | null>(null);
  const [cardBlockRevision, setCardBlockRevision] = useState(0);
  const [terminalReleaseAttemptId, setTerminalReleaseAttemptId] = useState<string | null>(null);
  const [releasingTerminal, setReleasingTerminal] = useState(false);
  const [cardSetupProvider, setCardSetupProvider] = useState<
    "ANDROID_PGW" | "MINU_AGENT"
  >("ANDROID_PGW");
  const [cardSetupBridgeUrl, setCardSetupBridgeUrl] = useState(
    DEFAULT_ANDROID_PGW_BRIDGE_URL,
  );
  const [cardSetupTerminalId, setCardSetupTerminalId] = useState("");
  const [cardSetupMinuUsername, setCardSetupMinuUsername] = useState("");
  const [cardSetupMinuPassword, setCardSetupMinuPassword] = useState("");
  const [cardSetupMinuBranchId, setCardSetupMinuBranchId] = useState("");
  const [cardSetupSubmitting, setCardSetupSubmitting] = useState(false);
  const [cardSetupError, setCardSetupError] = useState("");
  const [showCardTerminalSetup, setShowCardTerminalSetup] = useState(false);
  const [creditBorrowers, setCreditBorrowers] = useState<PosCreditBorrower[]>(
    [],
  );
  const [creditBorrowersLoading, setCreditBorrowersLoading] = useState(false);
  const [creditBorrowersError, setCreditBorrowersError] = useState("");
  const [creditSearch, setCreditSearch] = useState("");
  const [selectedCreditBorrowerId, setSelectedCreditBorrowerId] = useState("");
  const registeredCreditLookup = useRegisteredCreditBorrower(user.organizationId || "");
  const [creditTermMonths, setCreditTermMonths] = useState("1");
  const [creditNote, setCreditNote] = useState("");
  const [creditListOpen, setCreditListOpen] = useState(false);
  const [creditSales, setCreditSales] = useState<RestaurantCreditSale[]>([]);
  const [creditSalesLoading, setCreditSalesLoading] = useState(false);
  const [creditSalesError, setCreditSalesError] = useState("");
  const [creditSalesSearch, setCreditSalesSearch] = useState("");
  const [creditRepaymentId, setCreditRepaymentId] = useState("");
  const [creditRepaymentMessage, setCreditRepaymentMessage] = useState("");
  const [creditQPayRepayment, setCreditQPayRepayment] =
    useState<PendingCreditQPayRepayment | null>(null);
  const [creditQPayChecking, setCreditQPayChecking] = useState(false);
  const [creditQPayFinalizing, setCreditQPayFinalizing] = useState(false);
  const [creditQPayMessage, setCreditQPayMessage] = useState("");
  const [customerDisplaySuccess, setCustomerDisplaySuccess] =
    useState<RestaurantCustomerDisplaySuccess | null>(null);
  const [notice, setNotice] = useState("");
  const dismissNotice = useCallback(() => setNotice(""), []);
  const [borrowerDialogOpen, setBorrowerDialogOpen] = useState(false);
  const handleBorrowerCreated = (borrower: PosCreditBorrower) => {
    registeredCreditLookup.invalidate();
    void registeredCreditLookup.lookup(borrower.borrowerPhone || "");
    setCreditBorrowers((current) => [borrower, ...current.filter((item) => item.id !== borrower.id)]);
    setSelectedCreditBorrowerId(borrower.id);
    setCreditSearch("");
    setCreditBorrowersError("");
    setBorrowerDialogOpen(false);
    setNotice(`${borrower.borrowerName} зээлдэгчээр бүртгэгдлээ.`);
  };
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<PosReceipt | null>(null);
  const [lastReceiptContext, setLastReceiptContext] =
    useState<PaidReceiptContext | null>(null);
  const [receiptPreviewOpen, setReceiptPreviewOpen] = useState(false);
  const [salesHistoryOpen, setSalesHistoryOpen] = useState(false);
  const [salesHistory, setSalesHistory] = useState<
    RestaurantSalesHistoryItem[]
  >([]);
  const [salesHistoryTotal, setSalesHistoryTotal] = useState(0);
  const [salesHistoryLoading, setSalesHistoryLoading] = useState(false);
  const [salesHistoryError, setSalesHistoryError] = useState("");
  const [salesHistoryRange, setSalesHistoryRange] =
    useState<SalesHistoryRangeId>("7");
  const [selectedSaleHistoryId, setSelectedSaleHistoryId] = useState("");
  const [voidingSaleId, setVoidingSaleId] = useState("");
  const [tableToRemove, setTableToRemove] = useState<{
    id: string;
    label: string;
    branchId: string;
  } | null>(null);
  const [tableRemoving, setTableRemoving] = useState(false);
  const [tableRemoveError, setTableRemoveError] = useState("");
  const [tableManagerOpen, setTableManagerOpen] = useState(false);
  const [tableCreating, setTableCreating] = useState(false);
  const [tableCreateError, setTableCreateError] = useState("");
  const [tableManagerNotice, setTableManagerNotice] = useState("");
  const [newTableLabel, setNewTableLabel] = useState("");
  const [newTableZone, setNewTableZone] = useState("Гол заал");
  const [newTableSeats, setNewTableSeats] = useState("4");
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrSelectedTableId, setQrSelectedTableId] = useState("");
  const [qrTokensByTableId, setQrTokensByTableId] = useState<
    Record<string, string>
  >({});
  const [qrLoadingTableId, setQrLoadingTableId] = useState("");
  const [qrError, setQrError] = useState("");
  const qrPrintRef = useRef<HTMLDivElement>(null);
  const ebarimtQrRef = useRef<HTMLDivElement>(null);
  const companyLookupRequestRef = useRef(0);
  const customerDisplayChannelRef = useRef<BroadcastChannel | null>(null);
  const qpayFinalizedInvoiceRef = useRef<string | null>(null);
  const cardPaymentRunRef = useRef<CardPaymentRun | null>(null);
  const creditQPayFinalizedInvoiceRef = useRef<string | null>(null);

  const selectedRegister = useMemo(
    () =>
      registers.find((register) => register.id === selectedRegisterId) ?? null,
    [registers, selectedRegisterId],
  );
  const ebarimtReady = Boolean(selectedRegister?.ebarimtEnabled);
  const qrFiscalReceipts = useRestaurantQrFiscalReceipts(selectedRegister);
  const lookupCompanyBuyer =
    useCallback(async (): Promise<EbarimtTinLookupResult> => {
      const normalizedRegNo = companyRegNo.replace(/\D/g, "");
      if (!/^\d{7}$/.test(normalizedRegNo)) {
        throw new Error("Байгууллагын регистр 7 оронтой байна");
      }
      if (companyLookup?.regNo === normalizedRegNo) return companyLookup;

      const requestId = ++companyLookupRequestRef.current;
      setCompanyLookupLoading(true);
      setCompanyLookupError("");
      try {
        const result = await lookupEbarimtTin(
          normalizedRegNo,
          selectedRegister,
        );
        if (requestId === companyLookupRequestRef.current) {
          setCompanyLookup(result);
        }
        return result;
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Байгууллагын мэдээлэл шалгаж чадсангүй";
        if (requestId === companyLookupRequestRef.current) {
          setCompanyLookup(null);
          setCompanyLookupError(message);
        }
        throw new Error(message);
      } finally {
        if (requestId === companyLookupRequestRef.current) {
          setCompanyLookupLoading(false);
        }
      }
    }, [companyLookup, companyRegNo, selectedRegister]);

  const resolveEmployeeDiscount = useCallback(
    async (phone: string, syncUi = false): Promise<CafeRegularCustomer> => {
      const normalizedPhone = phone.replace(/\D/g, "").slice(-8);
      if (!/^\d{8}$/.test(normalizedPhone)) {
        throw new Error("Ажилтны утасны дугаар 8 оронтой байна");
      }
      if (!user.organizationId) {
        throw new Error("Байгууллагын мэдээлэл олдсонгүй");
      }

      if (syncUi) {
        setEmployeeDiscountLoading(true);
        setEmployeeDiscountError("");
      }
      try {
        const result = await lookupCafeRegularCustomer({
          organizationId: user.organizationId,
          phone: normalizedPhone,
          productIds: ticketLines.map((line) => line.id),
        });
        if (!result.found || result.customer.profileType !== "EMPLOYEE") {
          throw new Error("Ажилтны хөнгөлөлтийн бүртгэл олдсонгүй");
        }
        if (syncUi) {
          setEmployeeDiscount(result.customer);
          setEmployeePhone(result.customer.phone);
        }
        return result.customer;
      } catch (error) {
        if (syncUi) {
          setEmployeeDiscount(null);
          setEmployeeDiscountError(
            error instanceof Error
              ? error.message
              : "Ажилтны хөнгөлөлтийг шалгаж чадсангүй",
          );
        }
        throw error;
      } finally {
        if (syncUi) setEmployeeDiscountLoading(false);
      }
    },
    [ticketLines, user.organizationId],
  );

  useEffect(() => {
    setEmployeePhone("");
    setEmployeeDiscount(null);
    setEmployeeDiscountError("");
  }, [selectedTableId, selectedTicketId]);

  useEffect(() => {
    if (!ebarimtReady || ebarimtBuyerMode !== "B2B") return;
    if (companyRegNo.length !== 7) return;
    if (companyLookup?.regNo === companyRegNo) return;
    if (companyLookupLoading || companyLookupError) return;

    const timer = window.setTimeout(() => {
      void lookupCompanyBuyer().catch(() => null);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    companyLookup?.regNo,
    companyLookupError,
    companyLookupLoading,
    companyRegNo,
    ebarimtBuyerMode,
    ebarimtReady,
    lookupCompanyBuyer,
  ]);

  const resolveEbarimtBuyer = async (): Promise<EbarimtBuyer> => {
    if (!ebarimtReady || ebarimtBuyerMode === "B2C") {
      return { type: "B2C" };
    }
    const company = await lookupCompanyBuyer();
    return {
      type: "B2B",
      regNo: company.regNo,
      tin: company.tin,
      name: company.name,
    };
  };
  const shiftMatchesRegister =
    Boolean(shift?.registerId) && shift?.registerId === selectedRegister?.id;
  const countedCashItems = useMemo(
    () => buildCashCount(cashCounts),
    [cashCounts],
  );
  const hasCountedCash = countedCashItems.some((item) => item.count > 0);
  const countedCashTotal = useMemo(
    () => sumCashCount(countedCashItems),
    [countedCashItems],
  );
  const closingCashPreview = hasCountedCash
    ? countedCashTotal
    : Number(closingCash) || 0;
  const expectedCashPreview =
    (drawerSummary?.shift.id === shift?.id
      ? drawerSummary?.expectedCash
      : undefined) ?? shift?.expectedCash ?? 0;
  const closingDifferencePreview = roundMoney(
    closingCashPreview - expectedCashPreview,
  );
  const selectedShiftHistory = useMemo(
    () =>
      shiftHistory.find((item) => item.id === selectedShiftHistoryId) ??
      shiftHistory[0] ??
      null,
    [shiftHistory, selectedShiftHistoryId],
  );
  const shiftHistoryTotals = useMemo(
    () =>
      shiftHistory.reduce(
        (totals, item) => ({
          totalSales: roundMoney(totals.totalSales + item.totalSales),
          cashSales: roundMoney(totals.cashSales + item.cashSales),
          cardSales: roundMoney(totals.cardSales + item.cardSales),
          qpaySales: roundMoney(totals.qpaySales + item.qpaySales),
          creditSales: roundMoney(totals.creditSales + item.creditSales),
          salesCount: totals.salesCount + item.salesCount,
        }),
        {
          totalSales: 0,
          cashSales: 0,
          cardSales: 0,
          qpaySales: 0,
          creditSales: 0,
          salesCount: 0,
        },
      ),
    [shiftHistory],
  );
  const selectedShiftHistoryRange = useMemo(
    () =>
      SHIFT_HISTORY_RANGE_OPTIONS.find(
        (item) => item.id === shiftHistoryRange,
      ) ?? SHIFT_HISTORY_RANGE_OPTIONS[0],
    [shiftHistoryRange],
  );
  const selectedSalesHistory = useMemo(
    () =>
      salesHistory.find((item) => item.id === selectedSaleHistoryId) ??
      salesHistory[0] ??
      null,
    [salesHistory, selectedSaleHistoryId],
  );
  const salesHistoryTotals = useMemo(
    () =>
      salesHistory.reduce(
        (totals, item) => ({
          totalSales: roundMoney(
            totals.totalSales +
              (item.status === "VOIDED" ? 0 : item.grandTotal),
          ),
          cashSales: roundMoney(
            totals.cashSales +
              (item.status !== "VOIDED" && item.paymentMethod === "CASH"
                ? item.grandTotal
                : 0),
          ),
          cardSales: roundMoney(
            totals.cardSales +
              (item.status !== "VOIDED" && item.paymentMethod === "CARD"
                ? item.grandTotal
                : 0),
          ),
          qpaySales: roundMoney(
            totals.qpaySales +
              (item.status !== "VOIDED" && item.paymentMethod === "QPAY"
                ? item.grandTotal
                : 0),
          ),
          creditSales: roundMoney(
            totals.creditSales +
              (item.status !== "VOIDED" && item.paymentMethod === "CREDIT"
                ? item.grandTotal
                : 0),
          ),
        }),
        {
          totalSales: 0,
          cashSales: 0,
          cardSales: 0,
          qpaySales: 0,
          creditSales: 0,
        },
      ),
    [salesHistory],
  );
  const selectedSalesHistoryRange = useMemo(
    () =>
      SALES_HISTORY_RANGE_OPTIONS.find(
        (item) => item.id === salesHistoryRange,
      ) ?? SALES_HISTORY_RANGE_OPTIONS[0],
    [salesHistoryRange],
  );

  const loadSalesHistory = useCallback(
    async (signal?: AbortSignal) => {
      if (!user.organizationId) {
        setSalesHistory([]);
        setSalesHistoryTotal(0);
        setSelectedSaleHistoryId("");
        return;
      }
      setSalesHistoryLoading(true);
      setSalesHistoryError("");
      try {
        const rangeParams = getSalesHistoryRangeParams(salesHistoryRange);
        const data = await getRestaurantSalesHistory(
          user.organizationId,
          {
            branchId: selectedRegister?.branchId,
            page: 1,
            ...rangeParams,
          },
          signal,
        );
        const sales = Array.isArray(data.sales) ? data.sales : [];
        setSalesHistory(sales);
        setSalesHistoryTotal(data.total || sales.length);
        setSelectedSaleHistoryId((current) =>
          sales.some((item) => item.id === current)
            ? current
            : (sales[0]?.id ?? ""),
        );
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setSalesHistoryError(
          error instanceof Error
            ? error.message
            : "Борлуулалтын түүх авахад алдаа гарлаа",
        );
      } finally {
        setSalesHistoryLoading(false);
      }
    },
    [selectedRegister?.branchId, salesHistoryRange, user.organizationId],
  );

  const loadShiftHistory = useCallback(
    async (signal?: AbortSignal) => {
      setShiftHistoryLoading(true);
      setShiftHistoryError("");
      try {
        const rangeParams = getShiftHistoryRangeParams(shiftHistoryRange);
        const data = await getRestaurantShiftHistory(
          {
            branchId: selectedRegister?.branchId,
            status: "CLOSED",
            ...rangeParams,
          },
          signal,
        );
        const shifts = Array.isArray(data.shifts) ? data.shifts : [];
        setShiftHistory(shifts);
        setSelectedShiftHistoryId((current) =>
          shifts.some((item) => item.id === current)
            ? current
            : (shifts[0]?.id ?? ""),
        );
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setShiftHistoryError(
          error instanceof Error
            ? error.message
            : "Хаалтын түүх авахад алдаа гарлаа",
        );
      } finally {
        setShiftHistoryLoading(false);
      }
    },
    [selectedRegister?.branchId, shiftHistoryRange],
  );

  const refreshCashDrawerSummary = useCallback(
    async (signal?: AbortSignal) => {
      if (!shift?.id) return null;
      const requestId = ++drawerRequestId.current;
      setDrawerLoading(true);
      setDrawerError("");
      try {
        const summary = await getRestaurantCashDrawerSummary(shift.id, signal);
        if (signal?.aborted || requestId !== drawerRequestId.current) return null;
        setDrawerSummary(summary);
        return summary;
      } catch (error) {
        if (
          signal?.aborted ||
          requestId !== drawerRequestId.current ||
          (error instanceof DOMException && error.name === "AbortError")
        ) {
          return null;
        }
        setDrawerError(
          error instanceof Error
            ? error.message
            : "Кассын хаалтын мэдээлэл авахад алдаа гарлаа",
        );
        return null;
      } finally {
        if (requestId === drawerRequestId.current) setDrawerLoading(false);
      }
    },
    [shift?.id],
  );

  const selectedDiningTable =
    diningTables.find((table) => table.id === selectedTableId) ??
    diningTables[0] ??
    EMPTY_DINING_TABLE;
  const selectedTable = {
    ...selectedDiningTable,
    currentTicket:
      selectedDiningTable.currentTickets.find((ticket) => ticket.id === selectedTicketId) ??
      selectedDiningTable.currentTicket,
  };
  const activeTables = diningTables.filter(
    (table) => table.status !== "FREE",
  ).length;
  const openTicketCount = diningTables.reduce(
    (count, table) => count + table.currentTickets.filter(
      (ticket) => ticket.shiftId === shift?.id && ["OPEN", "KITCHEN", "READY", "SERVED"].includes(ticket.status),
    ).length,
    0,
  );
  const qrSelectedTable =
    diningTables.find((table) => table.id === qrSelectedTableId) ??
    selectedTable;
  const qrSelectedToken =
    (qrSelectedTable.id ? qrTokensByTableId[qrSelectedTable.id] : "") ||
    qrSelectedTable.qrToken ||
    "";
  const qrMenuUrl =
    qrSelectedToken && typeof window !== "undefined"
      ? `${window.location.origin}/menu/${encodeURIComponent(qrSelectedToken)}`
      : qrSelectedToken
        ? `/menu/${encodeURIComponent(qrSelectedToken)}`
        : "";

  const loadPosSetup = useCallback(async () => {
    setSetupLoading(true);
    setSetupError("");
    try {
      const [registerResult, shiftResult] = await Promise.allSettled([
        getRestaurantPosRegisters(),
        getCurrentRestaurantPosShift(),
      ]);
      if (registerResult.status === "rejected") {
        throw registerResult.reason;
      }

      const nextRegisters = registerResult.value;
      const currentShift =
        shiftResult.status === "fulfilled" ? shiftResult.value : null;
      setRegisters(nextRegisters);
      if (shiftResult.status === "fulfilled") {
        setShift(currentShift);
      }

      if (shiftResult.status === "rejected") {
        setSetupError(
          shiftResult.reason instanceof Error
            ? shiftResult.reason.message
            : "Нээлттэй ээлжийн мэдээлэл авахад алдаа гарлаа",
        );
      }

      const savedRegisterId =
        typeof window !== "undefined"
          ? window.localStorage.getItem(REGISTER_STORAGE_KEY)
          : null;
      const currentShiftRegister = nextRegisters.find(
        (register) => register.id === currentShift?.registerId,
      );
      const savedRegister = nextRegisters.find(
        (register) => register.id === savedRegisterId,
      );
      const nextRegister =
        currentShiftRegister ?? savedRegister ?? nextRegisters[0] ?? null;

      setSelectedRegisterId(nextRegister?.id ?? "");
      if (nextRegister && typeof window !== "undefined") {
        window.localStorage.setItem(REGISTER_STORAGE_KEY, nextRegister.id);
      }
      if (
        nextRegister &&
        shiftResult.status === "fulfilled" &&
        !currentShift
      ) {
        setShowOpenShift(true);
      }
    } catch (error) {
      setSetupError(
        error instanceof Error
          ? error.message
          : "POS кассын тохиргоо ачаалахад алдаа гарлаа",
      );
    } finally {
      setSetupLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPosSetup();
  }, [loadPosSetup]);

  useEffect(() => {
    if (setupLoading || registers.length > 0) return;

    const refreshSetup = () => {
      if (document.visibilityState === "visible") {
        void loadPosSetup();
      }
    };
    const refreshTimer = window.setInterval(refreshSetup, 15_000);

    window.addEventListener("focus", refreshSetup);
    window.addEventListener("online", refreshSetup);
    return () => {
      window.clearInterval(refreshTimer);
      window.removeEventListener("focus", refreshSetup);
      window.removeEventListener("online", refreshSetup);
    };
  }, [loadPosSetup, registers.length, setupLoading]);

  useEffect(() => {
    setDrawerSummary(null);
    setDrawerError("");
    setDrawerLoading(false);
    if (!shiftMatchesRegister) return;

    const controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState === "visible") {
        void refreshCashDrawerSummary(controller.signal);
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [shiftMatchesRegister, refreshCashDrawerSummary]);

  useEffect(() => {
    if (!showCloseShift || !shift?.id) return;
    const controller = new AbortController();
    void refreshCashDrawerSummary(controller.signal);
    return () => controller.abort();
  }, [showCloseShift, shift?.id, refreshCashDrawerSummary]);

  useEffect(() => {
    if (!showShiftHistory) return;
    const controller = new AbortController();
    void loadShiftHistory(controller.signal);
    return () => controller.abort();
  }, [showShiftHistory, loadShiftHistory]);

  useEffect(() => {
    if (!salesHistoryOpen) return;
    const controller = new AbortController();
    void loadSalesHistory(controller.signal);
    return () => controller.abort();
  }, [salesHistoryOpen, loadSalesHistory]);

  const loadMenu = useCallback(async () => {
    if (!selectedRegister?.branchId) {
      setMenuItems([]);
      setMenuLoading(false);
      return;
    }

    setMenuLoading(true);
    setMenuError("");
    try {
      const [products, nextCategories] = await Promise.all([
        getRestaurantPosProducts(selectedRegister.branchId, {
          restaurantMenuOnly: false,
        }),
        getRestaurantMenuCategories(selectedRegister.organizationId).catch(
          (error) => {
            console.warn(
              "Restaurant menu categories could not be loaded; showing products without category filters.",
              error,
            );
            return [] as RestaurantMenuCategory[];
          },
        ),
      ]);
      const configuredCategoryCodes = new Set(
        nextCategories.map((category) => category.code),
      );
      const nextItems = products
        .filter((product) => product.isActive)
        .map((product) => {
          const menuCategory =
            product.menuCategory &&
            configuredCategoryCodes.has(product.menuCategory)
              ? product.menuCategory
              : "OTHER";
          return {
            id: product.id,
            name: product.name,
            category: menuCategory,
            price: Number(product.price) || 0,
            available: Number(product.stockQty) || 0,
            taxRate: Number(product.taxRate) || 0,
            discountEligible:
              product.isRestaurantMenuItem &&
              product.menuCategory !== "DRINK" &&
              product.kitchenStation !== "BAR",
            tone: categoryTone(menuCategory),
            imageUrl: product.imageUrl || undefined,
          };
        });
      setMenuItems(nextItems);
      setMenuCategories(nextCategories);
    } catch (error) {
      setMenuError(
        error instanceof Error ? error.message : "Меню ачаалахад алдаа гарлаа",
      );
    } finally {
      setMenuLoading(false);
    }
  }, [selectedRegister?.branchId, selectedRegister?.organizationId]);

  useEffect(() => {
    void loadMenu();
  }, [loadMenu]);

  const loadCatalogProducts = useCallback(async () => {
    if (!selectedRegister?.branchId) {
      setCatalogProducts([]);
      return;
    }

    setCatalogLoading(true);
    setCatalogError("");
    try {
      const products = await getRestaurantPosProducts(
        selectedRegister.branchId,
        { restaurantMenuOnly: false },
      );
      setCatalogProducts(products);
    } catch (error) {
      setCatalogError(
        error instanceof Error
          ? error.message
          : "Бүтээгдэхүүний жагсаалт авахад алдаа гарлаа",
      );
    } finally {
      setCatalogLoading(false);
    }
  }, [selectedRegister?.branchId]);

  const loadCreditBorrowers = useCallback(async () => {
    if (!user.organizationId) {
      setCreditBorrowers([]);
      setSelectedCreditBorrowerId("");
      return;
    }

    setCreditBorrowersLoading(true);
    setCreditBorrowersError("");
    try {
      const customers = await getRestaurantCreditCustomers(
        user.organizationId,
        {
          limit: 100,
        },
      );
      setCreditBorrowers(customers);
      setSelectedCreditBorrowerId((current) =>
        customers.some((customer) => customer.id === current) ? current : "",
      );
    } catch (error) {
      setCreditBorrowersError(
        error instanceof Error
          ? error.message
          : "Зээлдэгчийн жагсаалт авахад алдаа гарлаа",
      );
      setCreditBorrowers([]);
      setSelectedCreditBorrowerId("");
    } finally {
      setCreditBorrowersLoading(false);
    }
  }, [user.organizationId]);

  useEffect(() => {
    if (paymentMethod !== "CREDIT") return;
    void loadCreditBorrowers();
  }, [loadCreditBorrowers, paymentMethod]);

  const loadCreditSales = useCallback(async () => {
    if (!user.organizationId) {
      setCreditSales([]);
      return;
    }

    setCreditSalesLoading(true);
    setCreditSalesError("");
    try {
      const credits = await getRestaurantCreditSales(user.organizationId, {
        branchId: selectedRegister?.branchId,
        limit: 100,
      });
      setCreditSales(credits);
    } catch (error) {
      setCreditSalesError(
        error instanceof Error
          ? error.message
          : "Зээлийн жагсаалт авахад алдаа гарлаа",
      );
      setCreditSales([]);
    } finally {
      setCreditSalesLoading(false);
    }
  }, [selectedRegister?.branchId, user.organizationId]);

  const openCreditList = () => {
    setCreditListOpen(true);
    setCreditSalesSearch("");
    setCreditRepaymentMessage("");
    setCreditSalesError("");
    void loadCreditSales();
  };

  const loadTables = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!selectedRegister?.branchId) {
        setDiningTables([]);
        setSelectedTableId("");
        setTicketLines([]);
        return;
      }

      if (!options?.silent) {
        setTablesLoading(true);
      }
      setTablesError("");
      try {
        let tables = await getRestaurantDiningTables(selectedRegister.branchId);
        if (tables.length === 0) {
          await bootstrapRestaurantDiningTables(selectedRegister.branchId);
          tables = await getRestaurantDiningTables(selectedRegister.branchId);
        }

        const mapped = tables.map(mapDiningTable);
        setDiningTables(mapped);
        setSelectedTableId((current) =>
          mapped.some((table) => table.id === current)
            ? current
            : (mapped[0]?.id ?? ""),
        );
      } catch (error) {
        setTablesError(
          error instanceof Error
            ? error.message
            : "Рестораны ширээ ачаалахад алдаа гарлаа",
        );
      } finally {
        if (!options?.silent) {
          setTablesLoading(false);
        }
      }
    },
    [selectedRegister?.branchId],
  );

  useEffect(() => {
    void loadTables();
  }, [loadTables]);

  useEffect(() => {
    if (!selectedRegister?.branchId) return;
    const refreshTimer = window.setInterval(() => {
      void loadTables({ silent: true });
    }, 5_000);
    return () => window.clearInterval(refreshTimer);
  }, [loadTables, selectedRegister?.branchId]);

  useEffect(() => {
    if (!selectedTable.id) {
      setTicketLines([]);
      return;
    }
    setTicketLines(mapTicketLines(selectedTable.currentTicket, menuItems));
    if (selectedTable.currentTicket) {
      setOrderMode(selectedTable.currentTicket.orderMode);
    } else {
      setOrderMode("DINE_IN");
    }
  }, [menuItems, selectedTable.currentTicket, selectedTable.id]);

  const categoryFilters = useMemo(
    () => [
      { id: "all", label: "Бүгд" },
      ...menuCategories.map((category) => ({
        id: category.code,
        label: category.name,
      })),
      ...(menuItems.some((item) => item.category === "OTHER")
        ? [{ id: "OTHER", label: "Бусад" }]
        : []),
    ],
    [menuCategories, menuItems],
  );

  useEffect(() => {
    if (
      menuCategories.length > 0 &&
      !menuCategories.some((category) => category.code === menuProductCategory)
    ) {
      setMenuProductCategory(menuCategories[0].code);
    }
  }, [menuCategories, menuProductCategory]);

  useEffect(() => {
    if (
      activeCategory !== "all" &&
      !categoryFilters.some((category) => category.id === activeCategory)
    ) {
      setActiveCategory("all");
    }
  }, [activeCategory, categoryFilters]);

  const filteredMenu = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return menuItems.filter((item) => {
      const matchesCategory =
        activeCategory === "all" || item.category === activeCategory;
      const matchesQuery =
        !normalizedQuery ||
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.category.toLowerCase().includes(normalizedQuery);
      return matchesCategory && matchesQuery;
    });
  }, [activeCategory, menuItems, query]);
  const filteredCatalogProducts = useMemo(() => {
    const normalizedQuery = productSearch.trim().toLowerCase();
    return catalogProducts.filter((product) => {
      if (!normalizedQuery) return true;
      return (
        product.name.toLowerCase().includes(normalizedQuery) ||
        product.sku.toLowerCase().includes(normalizedQuery) ||
        (product.barcode || "").toLowerCase().includes(normalizedQuery)
      );
    });
  }, [catalogProducts, productSearch]);
  const availableCatalogProducts = filteredCatalogProducts.filter(
    (product) => !product.isRestaurantMenuItem,
  );
  const employeePricingEnabled = hasEmployeePricing(user.organizationId);
  const employeeNeedsCheck = Boolean(employeeDiscount?.employeePrices &&
    ticketLines.some((line) => employeeDiscount.employeePrices?.[line.id] === undefined));
  const saleLines = useMemo(() => ticketLines.map((line) => ({
    productId: line.id, qty: line.qty, taxRate: line.taxRate,
    ...restaurantLinePrice(line.id, line.price, calculateRestaurantSelectedUnitDiscount({
      unitPrice: line.price, discountPercent: line.discountPercent,
    }), employeeDiscount),
  })), [ticketLines, employeeDiscount]);
  const { subtotal, discount, total } = restaurantCartTotals(saleLines);
  const zeroCostEmployeeSale = Boolean(employeeDiscount?.employeePrices && !employeeNeedsCheck && total === 0);
  const checkoutMethod = zeroCostEmployeeSale ? "CASH" : paymentMethod;
  const selectedPayment =
    paymentOptions.find((option) => option.value === paymentMethod) ??
    paymentOptions[0];
  const SelectedPaymentIcon = selectedPayment.icon;
  const normalizedCreditSearch = creditSearch.trim().toLowerCase();
  const filteredCreditBorrowers = creditBorrowers.filter((borrower) => {
    if (!normalizedCreditSearch) return true;
    return [
      borrower.borrowerName,
      borrower.borrowerPhone,
      borrower.borrowerEmail,
      borrower.borrowerAddress,
      borrower.employeeName,
      borrower.borrowerId,
    ]
      .filter(Boolean)
      .some((value) =>
        String(value).toLowerCase().includes(normalizedCreditSearch),
      );
  });
  const selectedCreditBorrower =
    creditBorrowers.find(
      (borrower) => borrower.id === selectedCreditBorrowerId,
    ) ?? null;
  const registeredCreditUser = selectedCreditBorrower ? verifiedCreditBorrower(
    registeredCreditLookup.state, user.organizationId || "", selectedCreditBorrower.borrowerPhone || "",
  ) : null;
  const safeCreditTermMonths = readCreditTermMonths(creditTermMonths);
  const creditDueDate = addCreditMonths(new Date(), safeCreditTermMonths);
  const creditDueDateLabel = new Intl.DateTimeFormat("mn-MN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(creditDueDate);
  const normalizedCreditSalesSearch = creditSalesSearch.trim().toLowerCase();
  const filteredCreditSales = creditSales.filter((credit) => {
    if (!normalizedCreditSalesSearch) return true;
    return [
      credit.borrowerName,
      credit.borrowerPhone,
      credit.employeeName,
      credit.receiptNo,
      credit.borrowerId,
      ...credit.lines.map((line) => line.productName),
    ]
      .filter(Boolean)
      .some((value) =>
        String(value).toLowerCase().includes(normalizedCreditSalesSearch),
      );
  });
  const filteredCreditSalesTotalDue = filteredCreditSales.reduce(
    (sum, credit) => sum + Number(credit.totalDue || 0),
    0,
  );
  const filteredCreditSaleGroups = useMemo(() => {
    const groups = new Map<string, RestaurantCreditSaleGroup>();

    for (const credit of filteredCreditSales) {
      const key = getCreditSaleGroupKey(credit);
      const existing = groups.get(key);
      if (existing) {
        existing.credits.push(credit);
        existing.totalDue += Number(credit.totalDue || 0);
        existing.totalLines += credit.lines.length;
        existing.overdue = existing.overdue || credit.status === "OVERDUE";
        if (
          new Date(credit.createdAt).getTime() <
          new Date(existing.createdAt).getTime()
        ) {
          existing.createdAt = credit.createdAt;
        }
        if (
          credit.dueDate &&
          (!existing.dueDate ||
            new Date(credit.dueDate).getTime() <
              new Date(existing.dueDate).getTime())
        ) {
          existing.dueDate = credit.dueDate;
        }
        continue;
      }

      groups.set(key, {
        key,
        borrowerName: credit.borrowerName,
        borrowerPhone: credit.borrowerPhone,
        employeeName: credit.employeeName,
        borrowerId: credit.borrowerId,
        credits: [credit],
        totalDue: Number(credit.totalDue || 0),
        totalLines: credit.lines.length,
        overdue: credit.status === "OVERDUE",
        createdAt: credit.createdAt,
        dueDate: credit.dueDate,
      });
    }

    return [...groups.values()].sort((a, b) =>
      a.borrowerName.localeCompare(b.borrowerName),
    );
  }, [filteredCreditSales]);
  const totalOpenCreditDue = creditSales.reduce(
    (sum, credit) => sum + Number(credit.totalDue || 0),
    0,
  );
  const qpayPending = qpayCheckout?.invoice.status === "PENDING";
  const qpayPaymentActive = Boolean(qpayCheckout);
  const effectiveCardProvider = getEffectiveCardProvider(selectedRegister);
  const cardTerminalReady = Boolean(
    selectedRegister?.cardEnabled &&
    effectiveCardProvider &&
    (effectiveCardProvider === "ANDROID_PGW"
      ? selectedRegister.terminalBridgeUrl
      : selectedRegister.cardTerminalId),
  );
  const cardTerminalBlock = effectiveCardProvider === "MINU_AGENT" && cardBlockState?.registerId === selectedRegisterId
    ? cardBlockState.block
    : null;
  const cardTerminalLabel = effectiveCardProvider
    ? effectiveCardProvider === "ANDROID_PGW"
      ? `Android PGW · ${selectedRegister?.terminalBridgeUrl || DEFAULT_ANDROID_PGW_BRIDGE_URL}`
      : `${effectiveCardProvider} · ${selectedRegister?.cardTerminalId || "terminalId дутуу"}`
    : "Terminal тохируулаагүй";
  const cardPaymentModeLabel = cardTerminalReady
    ? `${cardTerminalLabel} · ${cardTerminalSourceLabel(selectedRegister?.cardTerminalSource)}`
    : "Terminal тохиргоогүй. Картын төлбөр manual-аар бүртгэгдэнэ.";
  const selectedTicketPaid = selectedTable.currentTicket?.status === "PAID";
  const selectedTicketActive = Boolean(
    selectedTable.currentTicket && !selectedTicketPaid,
  );
  const hasUnsentItems = ticketLines.some((line) => line.qty > line.sentQty);
  const ebarimtBuyerReady =
    !ebarimtReady ||
    checkoutMethod === "CREDIT" ||
    ebarimtBuyerMode === "B2C" ||
    (companyLookup?.regNo === companyRegNo && Boolean(companyLookup.tin));
  const canCheckout =
    Boolean(selectedRegister && shiftMatchesRegister) &&
    Boolean(selectedTable.id) &&
    !selectedTicketPaid &&
    ticketLines.length > 0 &&
    (total > 0 || zeroCostEmployeeSale) &&
    !qpayPaymentActive &&
    !cardProcessing &&
    !checkoutSubmitting &&
    (checkoutMethod !== "CARD" || (!cardTerminalBlock && !releasingTerminal)) &&
    !qpayFinalizing &&
    !employeeDiscountLoading &&
    (!employeePricingEnabled || !employeePhone || Boolean(employeeDiscount && !employeeNeedsCheck)) &&
    !ticketSaving &&
    !kitchenSubmitting &&
    ebarimtBuyerReady &&
    (checkoutMethod !== "CREDIT" || Boolean(selectedCreditBorrower && registeredCreditUser)) &&
    !(
      ebarimtReady &&
      checkoutMethod !== "CREDIT" &&
      ebarimtBuyerMode === "B2B" &&
      companyLookupLoading
    ) &&
    !cancellingLineId &&
    !clearSubmitting;
  const canSendKitchen =
    orderMode === "DINE_IN" &&
    Boolean(selectedTable.currentTicket || ticketLines.length > 0) &&
    Boolean(shiftMatchesRegister) &&
    !selectedTicketPaid &&
    !qpayPaymentActive &&
    hasUnsentItems &&
    !ticketSaving &&
    !kitchenSubmitting &&
    !cancellingLineId &&
    !clearSubmitting;

  useEffect(() => {
    setTerminalReleaseAttemptId(null);
  }, [paymentDialogOpen, paymentMethod, selectedRegisterId]);

  useEffect(() => {
    if (!paymentDialogOpen || paymentMethod !== "CARD" || effectiveCardProvider !== "MINU_AGENT" || !selectedRegisterId) return;
    let active = true;
    let loading = false;
    const refresh = async () => {
      if (loading) return;
      loading = true;
      try {
        const result = await getDeferredRestaurantCards(selectedRegisterId);
        if (active && result.terminalBlock !== undefined) {
          setCardBlockState({ registerId: selectedRegisterId, block: result.terminalBlock });
        }
      } catch {
        // Keep the latest known lock across temporary connection errors.
      } finally {
        loading = false;
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [paymentDialogOpen, paymentMethod, effectiveCardProvider, selectedRegisterId, cardBlockRevision]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(RESTAURANT_CUSTOMER_DISPLAY_CHANNEL);
    customerDisplayChannelRef.current = channel;
    return () => {
      channel.close();
      customerDisplayChannelRef.current = null;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (cardPaymentRunRef.current) {
        cardPaymentRunRef.current.cancelled = true;
        cardPaymentRunRef.current.abortController.abort();
      }
    };
  }, []);

  useEffect(() => {
    if (!customerDisplaySuccess) return;
    const timer = window.setTimeout(
      () => setCustomerDisplaySuccess(null),
      10_000,
    );
    return () => window.clearTimeout(timer);
  }, [customerDisplaySuccess]);

  useEffect(() => {
    const displayQPay = qpayCheckout
      ? {
          invoiceId: qpayCheckout.invoice.invoiceId,
          amount: qpayCheckout.amount,
          qrText: qpayCheckout.invoice.qrText,
          qrImage: qpayCheckout.invoice.qrImage,
          status: qpayCheckout.invoice.status,
          expiresAt: qpayCheckout.invoice.expiresAt,
          deepLinks: qpayCheckout.invoice.deepLinks,
        }
      : creditQPayRepayment
        ? {
            invoiceId: creditQPayRepayment.invoice.invoiceId,
            amount: creditQPayRepayment.amount,
            qrText: creditQPayRepayment.invoice.qrText,
            qrImage: creditQPayRepayment.invoice.qrImage,
            status: creditQPayRepayment.invoice.status,
            expiresAt: creditQPayRepayment.invoice.expiresAt,
            deepLinks: creditQPayRepayment.invoice.deepLinks,
          }
        : null;
    const displayLines = creditQPayRepayment
      ? creditQPayRepayment.credits.flatMap((credit) =>
          credit.lines.map((line) => ({
            id: `${credit.id}:${line.id}`,
            name: line.productName,
            qty: line.qty,
            sentQty: line.qty,
            unitPrice: line.unitPrice,
            lineTotal: line.lineTotal,
          })),
        )
      : ticketLines.map((line, index) => ({
          id: line.id,
          name: line.name,
          qty: line.qty,
          sentQty: line.sentQty,
          unitPrice: saleLines[index].unitPrice - saleLines[index].discountAmount,
          lineTotal: roundMoney((saleLines[index].unitPrice - saleLines[index].discountAmount) * line.qty),
          note: line.note.trim() || undefined,
          imageUrl: line.imageUrl,
        }));
    const displayTotals = creditQPayRepayment
      ? {
          subtotal: creditQPayRepayment.amount,
          discount: 0,
          total: creditQPayRepayment.amount,
        }
      : {
          subtotal,
          discount,
          total,
        };

    const payload: RestaurantCustomerDisplayPayload = {
      organizationName: user.organizationName || "MGL Store Restaurant",
      branchName: selectedRegister?.branch.name || "Салбар сонгогдоогүй",
      registerName:
        selectedRegister?.label || selectedRegister?.name || "Restaurant POS",
      tableLabel: creditQPayRepayment
        ? `Зээлийн төлөлт · ${creditQPayRepayment.credit.borrowerName}`
        : selectedTable.label,
      orderMode,
      paymentMethod: creditQPayRepayment ? "QPAY" : paymentMethod,
      lines: displayLines,
      totals: displayTotals,
      qpay: displayQPay,
      message: creditQPayMessage || qpayMessage || cardMessage || notice,
      success: customerDisplaySuccess,
      updatedAt: Date.now(),
    };

    try {
      window.localStorage.setItem(
        RESTAURANT_CUSTOMER_DISPLAY_STORAGE_KEY,
        JSON.stringify(payload),
      );
      customerDisplayChannelRef.current?.postMessage(payload);
    } catch {
      // Customer display sync is best-effort; POS flow should continue.
    }
  }, [
    customerDisplaySuccess,
    cardMessage,
    creditQPayMessage,
    creditQPayRepayment,
    discount,
    saleLines,
    notice,
    orderMode,
    paymentMethod,
    qpayCheckout,
    qpayMessage,
    selectedRegister?.branch.name,
    selectedRegister?.label,
    selectedRegister?.name,
    selectedTable.label,
    subtotal,
    ticketLines,
    total,
    user.organizationName,
  ]);

  const updateTableTicket = (
    tableId: string,
    ticket: RestaurantTicket | null,
  ) => {
    setDiningTables((current) =>
      current.map((table) => {
        if (table.id !== tableId) return table;
        const previousTicketId = tableId === selectedTable.id
          ? selectedTable.currentTicket?.id
          : table.currentTicket?.id;
        const currentTickets = ticket
          ? [ticket, ...table.currentTickets.filter((item) => item.id !== ticket.id)]
          : table.currentTickets.filter((item) => item.id !== previousTicketId);
        const currentTicket = ticket ?? currentTickets[0] ?? null;
        return {
          ...table,
          currentTicket,
          currentTickets,
          total: currentTickets.reduce((sum, item) => sum + item.total, 0),
          status: currentTicket
            ? currentTicket.status === "OPEN"
              ? "OPEN"
              : currentTicket.status === "READY"
                ? "READY"
                : currentTicket.status === "PAID"
                  ? "PAID"
                  : "KITCHEN"
            : "FREE",
        };
      }),
    );
  };

  const persistTicketLines = async (
    nextLines: TicketLine[],
    nextMode: OrderMode = orderMode,
    employeePricing?: ReturnType<typeof employeePricingSelection>,
  ) => {
    if (
      !selectedRegister ||
      !selectedTable.id ||
      !shiftMatchesRegister ||
      !shift
    ) {
      throw new Error("Нээлттэй POS ээлж болон ширээ шаардлагатай.");
    }
    if (selectedTable.currentTicket?.status === "PAID") {
      throw new Error(
        "Энэ ticket төлөгдсөн байна. Шинэ захиалга авахын өмнө ширээг чөлөөлнө үү.",
      );
    }

    setTicketLines(nextLines);
    setTicketSaving(true);
    setCheckoutError("");
    const targetTableId = selectedTable.id;
    try {
      const ticket = await saveRestaurantTicket({
        branchId: selectedRegister.branchId,
        shiftId: shift.id,
        tableId: targetTableId,
        orderMode: nextMode,
        employeePricing,
        lines: nextLines.map((line) => ({
          productId: line.id,
          qty: line.qty,
          note: line.note,
          applyDiscount: line.applyDiscount,
          discountPercent: line.discountPercent,
        })),
      });
      updateTableTicket(targetTableId, ticket);
      setTicketLines(mapTicketLines(ticket, menuItems));
      void loadTables({ silent: true });
      return ticket;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Ticket хадгалахад алдаа гарлаа";
      setCheckoutError(message);
      await loadTables();
      throw error;
    } finally {
      setTicketSaving(false);
    }
  };

  const buildSaleNote = (
    lines: TicketLine[],
    mode: OrderMode,
    tableLabel: string,
  ) => {
    const lineNotes = lines
      .filter((line) => line.note.trim())
      .map((line) => `${line.name}: ${line.note.trim()}`)
      .join("; ");

    return [
      `Restaurant ${orderModeCopy[mode]}`,
      mode === "DINE_IN" ? `Ширээ ${tableLabel}` : "",
      lineNotes,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const buildCreditPaymentMeta = (
    borrower: PosCreditBorrower,
    amount: number,
  ): SaleCreditPaymentMeta => {
    if (!registeredCreditUser) throw new Error("Зээлдэгчийн MGL бүртгэлийг дахин шалгана уу.");
    const safeAmount = Math.max(0, Number(amount) || 0);
    const dueDate = addCreditMonths(new Date(), safeCreditTermMonths);
    return {
      borrowerUserId: registeredCreditUser.id,
      targetType: borrower.targetType,
      borrowerId: borrower.borrowerId,
      borrowerName: borrower.targetType === "COMPANY" ? borrower.borrowerName : registeredCreditUser.fullName,
      borrowerPhone: registeredCreditUser.phoneNumber,
      borrowerEmail: registeredCreditUser.email || undefined,
      borrowerAddress: borrower.borrowerAddress || undefined,
      employeeId: borrower.targetType === "COMPANY" ? registeredCreditUser.id : undefined,
      employeeName: borrower.targetType === "COMPANY" ? registeredCreditUser.fullName : undefined,
      termMonths: safeCreditTermMonths,
      monthlyInterestRate: CREDIT_MONTHLY_INTEREST_RATE,
      principal: safeAmount,
      totalInterest: 0,
      totalDue: safeAmount,
      dueDate: dueDate.toISOString(),
      note: creditNote.trim() || undefined,
    };
  };

  const issueEbarimtForReceipt = async (
    saleReceipt: PosReceipt,
    buyer: EbarimtBuyer,
  ): Promise<PosReceipt> => {
    if (
      !selectedRegister?.ebarimtEnabled ||
      saleReceipt.ebarimt?.status === "SUCCESS" ||
      String(saleReceipt.paymentMethod).toUpperCase() === "CREDIT"
    ) {
      return saleReceipt;
    }

    const paymentMethod = String(saleReceipt.paymentMethod).toUpperCase();
    const fallbackMethod: SalePaymentLine["method"] =
      paymentMethod === "CASH"
        ? "CASH"
        : paymentMethod === "CARD"
          ? "CARD"
          : "QR";
    const fallbackPayment: SalePaymentLine = {
      method: fallbackMethod,
      amount: saleReceipt.grandTotal,
    };

    try {
      const payload = await issueLocalEbarimtReceipt(
        saleReceipt,
        saleReceipt.paymentBreakdown?.length
          ? saleReceipt.paymentBreakdown
          : [fallbackPayment],
        selectedRegister,
        buyer,
      );
      let finalReceipt: PosReceipt = {
        ...saleReceipt,
        ebarimt: mapEbarimtPayload(payload),
      };
      try {
        const saved = await attachEbarimtReceipt(saleReceipt.id, payload);
        finalReceipt = {
          ...finalReceipt,
          ebarimt: saved.ebarimt || finalReceipt.ebarimt,
        };
      } catch (error) {
        console.warn(
          "Restaurant POS eBarimt was issued but could not be attached to the sale",
          error,
        );
      }
      void sendLocalEbarimtData(selectedRegister).catch((error) => {
        console.warn("Restaurant POS eBarimt sendData failed", error);
      });
      return finalReceipt;
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : "Ebarimt баримт үүсгэж чадсангүй";
      const failedPayload: AttachEbarimtPayload = {
        status: "FAILED",
        error: errorMessage,
        receiptType: buyer.type,
        customerName: buyer.type === "B2B" ? buyer.name : null,
        customerTin: buyer.type === "B2B" ? buyer.tin : null,
        customerRegNo: buyer.type === "B2B" ? buyer.regNo : null,
      };
      await attachEbarimtReceipt(saleReceipt.id, failedPayload).catch(
        () => null,
      );
      return {
        ...saleReceipt,
        ebarimt: mapEbarimtPayload(failedPayload),
      };
    }
  };

  const printReceipt = (
    receipt: PosReceipt,
    context?: Partial<PaidReceiptContext>,
  ) => {
    if (!selectedRegister) return;
    const savedContext =
      lastReceipt?.id === receipt.id ? lastReceiptContext : null;
    const receiptOrderMode =
      context?.orderMode ?? savedContext?.orderMode ?? orderMode;
    const receiptTableLabel =
      context?.tableLabel ?? savedContext?.tableLabel ?? selectedTable.label;
    const receiptTicketNo =
      context?.ticketNo ?? savedContext?.ticketNo ?? receipt.receiptNo;
    printRestaurantReceipt(receipt, {
      organizationName: user.organizationName || "MGL Store Restaurant",
      registerName: selectedRegister.label || selectedRegister.name,
      orderLabel:
        receiptOrderMode === "DINE_IN"
          ? [
              orderModeCopy[receiptOrderMode],
              receiptTableLabel ? `Ширээ ${receiptTableLabel}` : "",
            ]
              .filter(Boolean)
              .join(" · ")
          : orderModeCopy[receiptOrderMode],
      ticketNo: formatRestaurantOrderNumber(receiptTicketNo, receipt.id),
      qrMarkup:
        receipt.ebarimt?.status === "SUCCESS"
          ? ebarimtQrRef.current?.querySelector("svg")?.outerHTML || ""
          : "",
    });
  };

  const queueReceiptPrint = (
    receipt: PosReceipt,
    context: PaidReceiptContext,
  ) => {
    let attempts = 0;
    const printWhenQrIsReady = () => {
      const waitingForQr =
        receipt.ebarimt?.status === "SUCCESS" &&
        Boolean(receipt.ebarimt.qrData) &&
        !ebarimtQrRef.current?.querySelector("svg");
      if (waitingForQr && attempts < 20) {
        attempts += 1;
        window.setTimeout(printWhenQrIsReady, 100);
        return;
      }
      printReceipt(receipt, context);
    };
    window.setTimeout(printWhenQrIsReady, 100);
  };

  const reprintSalesHistoryReceipt = (
    sale: RestaurantSalesHistoryItem | null,
  ) => {
    if (!sale) return;
    const receipt = mapSalesHistoryToReceipt(sale);
    const receiptContext: PaidReceiptContext = {
      orderMode: sale.orderMode || "DINE_IN",
      tableLabel: "",
      ticketNo: sale.ticketNo || sale.receiptNo,
    };
    setLastReceipt(receipt);
    setLastReceiptContext(receiptContext);
    queueReceiptPrint(receipt, receiptContext);
    setNotice(`Баримт ${sale.receiptNo} дахин хэвлэгдлээ.`);
  };

  const previewSalesHistoryReceipt = (
    sale: RestaurantSalesHistoryItem | null,
  ) => {
    if (!sale) return;
    setLastReceipt(mapSalesHistoryToReceipt(sale));
    setLastReceiptContext({
      orderMode: sale.orderMode || "DINE_IN",
      tableLabel: "",
      ticketNo: sale.ticketNo || sale.receiptNo,
    });
    setReceiptPreviewOpen(true);
  };

  const handleVoidSalesHistoryReceipt = async (
    sale: RestaurantSalesHistoryItem | null,
  ) => {
    if (!sale || sale.status === "VOIDED") return;
    const defaultReason =
      sale.paymentMethod === "CARD"
        ? "Картын буцаалт хийсэн"
        : sale.paymentMethod === "QPAY"
          ? "Minu буцаалт хийсэн"
          : "Бараа буцаалт";
    const reason = window.prompt(
      `Баримт цуцлах шалтгаанаа оруулна уу.\nReceipt: ${sale.receiptNo}`,
      defaultReason,
    );
    if (!reason?.trim()) return;

    const paymentWarning =
      sale.paymentMethod === "CARD"
        ? "Картын мөнгийг terminal/provider талд буцаасан эсэхээ шалгана уу. "
        : sale.paymentMethod === "QPAY"
          ? "Minu мөнгийг Minu талд эсвэл гараар буцаасан эсэхээ шалгана уу. "
          : sale.paymentMethod === "CASH"
            ? "Бэлэн мөнгийг хэрэглэгчид буцааж өгсөн эсэхээ шалгана уу. "
            : "Төлбөрийн буцаалтаа шалгана уу. ";

    if (
      !window.confirm(
        `${paymentWarning}Систем дээр баримт VOIDED болж, барааны нөөц буцаж нэмэгдэнэ. Үргэлжлүүлэх үү?`,
      )
    ) {
      return;
    }

    setVoidingSaleId(sale.id);
    setSalesHistoryError("");
    try {
      const result = await voidRestaurantSale(sale.id, reason.trim());
      setNotice(result.message || `Баримт ${sale.receiptNo} цуцлагдлаа.`);
      await Promise.all([loadSalesHistory(), refreshCashDrawerSummary()]);
    } catch (error) {
      setSalesHistoryError(
        error instanceof Error ? error.message : "Баримт цуцлахад алдаа гарлаа",
      );
    } finally {
      setVoidingSaleId("");
    }
  };

  const completePaidSale = async (
    receipt: PosReceipt,
    ticket: RestaurantTicket,
    mode: OrderMode,
    tableLabel: string,
    ebarimtBuyer: EbarimtBuyer,
  ) => {
    const finalReceipt = await issueEbarimtForReceipt(receipt, ebarimtBuyer);
    const receiptContext: PaidReceiptContext = {
      orderMode: mode,
      tableLabel,
      ticketNo: ticket.ticketNo,
    };
    setLastReceipt(finalReceipt);
    setLastReceiptContext(receiptContext);
    setEbarimtBuyerMode("B2C");
    setCompanyRegNo("");
    setCompanyLookup(null);
    setCompanyLookupError("");
    setEmployeePhone("");
    setEmployeeDiscount(null);
    setEmployeeDiscountError("");
    setReceiptPreviewOpen(true);
    setCustomerDisplaySuccess({
      title: "Төлбөр амжилттай",
      text: `Баримт ${finalReceipt.receiptNo} хэвлэгдлээ.`,
      receiptNo: finalReceipt.receiptNo,
      amount: finalReceipt.grandTotal,
      paymentMethod: finalReceipt.paymentMethod,
      ts: Date.now(),
    });
    const paidTicket: RestaurantTicket = {
      ...ticket,
      ...(ticket.employeePriceQuoteId ? {
        total: finalReceipt.grandTotal,
        items: ticket.items.map((item) => {
          const paid = finalReceipt.lines.find((line) => line.productId === item.productId);
          return { ...item, price: paid && paid.qty > 0 ? roundMoney(paid.lineTotal / paid.qty) : item.price,
            applyDiscount: false, discountPercent: 0 };
        }),
      } : {}),
      status: "PAID",
      closedAt: new Date().toISOString(),
    };
    updateTableTicket(ticket.tableId || selectedTable.id, paidTicket);
    setTicketLines(mapTicketLines(paidTicket, menuItems));
    const ebarimtFailure =
      finalReceipt.ebarimt?.status === "FAILED"
        ? ` Ebarimt үүссэнгүй: ${finalReceipt.ebarimt.error || "PosAPI алдаа гарлаа"}.`
        : "";
    setNotice(
      (mode === "DINE_IN"
        ? `Төлбөр амжилттай: ${finalReceipt.receiptNo}. Ширээ "Төлсөн" төлөвтэй хэвээр байна — үйлчлүүлэгч гарсны дараа ширээг чөлөөлнө үү.`
        : `Төлбөр амжилттай: ${finalReceipt.receiptNo}. Захиалга гал тогоо руу автоматаар илгээгдлээ.`) +
        ebarimtFailure,
    );
    setPaymentDialogOpen(false);
    queueReceiptPrint(finalReceipt, receiptContext);
    await Promise.all([loadMenu(), loadTables(), refreshCashDrawerSummary()]);
  };

  const finalizeQPayCheckout = async (
    checkout: PendingQPayCheckout,
    paidInvoice: RestaurantPosQPayInvoice,
  ) => {
    if (qpayFinalizing) return;
    if (!selectedRegister || !shift || !user.organizationId) {
      setQpayMessage("POS register болон нээлттэй ээлж шаардлагатай.");
      return;
    }

    setQpayFinalizing(true);
    setCheckoutSubmitting(true);
    setCheckoutError("");
    setQpayMessage("Minu төлбөр баталгаажлаа. Борлуулалт бүртгэж байна...");
    try {
      const receipt = await createRestaurantQPaySale({
        shiftId: shift.id,
        branchId: selectedRegister.branchId,
        registerId: selectedRegister.id,
        organizationId: user.organizationId,
        restaurantTicketId: checkout.ticket.id,
        clientSaleId: `restaurant-qpay-${paidInvoice.invoiceId}`,
        total: checkout.amount,
        qpayInvoiceId: paidInvoice.invoiceId,
        regularCustomerPhone: checkout.discountProfile?.phone,
        employeePriceQuoteId: checkout.ticket.employeePriceQuoteId,
        note: checkout.note,
        lines: checkout.lines,
      });
      setQpayCheckout(null);
      setQpayMessage("");
      await completePaidSale(
        receipt,
        checkout.ticket,
        checkout.orderMode,
        checkout.tableLabel,
        checkout.ebarimtBuyer,
      );
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Minu борлуулалт бүртгэхэд алдаа гарлаа";
      setQpayMessage(message);
      setCheckoutError(message);
    } finally {
      setCheckoutSubmitting(false);
      setQpayFinalizing(false);
    }
  };

  const ensureQrTokenForTable = async (table: DiningTable) => {
    if (!selectedRegister || !table.id) {
      throw new Error("QR үүсгэхийн тулд POS register болон ширээ сонгоно уу.");
    }
    const existingToken = qrTokensByTableId[table.id] || table.qrToken;
    if (existingToken) return existingToken;

    setQrLoadingTableId(table.id);
    setQrError("");
    try {
      const result = await ensureRestaurantTableQrToken({
        branchId: selectedRegister.branchId,
        tableId: table.id,
      });
      setQrTokensByTableId((current) => ({
        ...current,
        [table.id]: result.qrToken,
      }));
      setDiningTables((current) =>
        current.map((item) =>
          item.id === table.id ? { ...item, qrToken: result.qrToken } : item,
        ),
      );
      return result.qrToken;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Ширээний QR үүсгэхэд алдаа гарлаа";
      setQrError(message);
      throw error;
    } finally {
      setQrLoadingTableId("");
    }
  };

  const handleOpenQrModal = async () => {
    const table = selectedTable.id ? selectedTable : diningTables[0];
    setQrModalOpen(true);
    setQrSelectedTableId(table?.id ?? "");
    setQrError("");
    if (!table?.id) {
      setQrError("QR үүсгэх ширээ олдсонгүй.");
      return;
    }
    try {
      await ensureQrTokenForTable(table);
    } catch {
      // qrError is set by ensureQrTokenForTable.
    }
  };

  const openProductManager = () => {
    if (cashierOnly) return;
    setProductManagerOpen(true);
    setProductManagerMode("new");
    setCatalogError("");
    setMenuProductCategory("HOT");
    setMenuProductStation("HOT_KITCHEN");
    setMenuProductPreparationMinutes("15");
    setNewProductName("");
    setNewProductPrice("");
    setNewProductStock("100");
  };

  const readPreparationMinutes = () => {
    const value = Math.floor(Number(menuProductPreparationMinutes || 0));
    return Number.isFinite(value) ? Math.min(1440, Math.max(0, value)) : 0;
  };

  const handleEnableMenuProduct = async (product: RestaurantPosProduct) => {
    if (cashierOnly) return;
    setProductManagerSaving(true);
    setCatalogError("");
    try {
      await enableRestaurantMenuProduct({
        productId: product.id,
        menuCategory: menuProductCategory,
        kitchenStation: menuProductStation,
        preparationMinutes: readPreparationMinutes(),
        classificationCode: defaultMenuClassificationCode,
      });
      setNotice(`"${product.name}" рестораны менюд нэмэгдлээ.`);
      setProductManagerOpen(false);
      await loadMenu();
      await loadCatalogProducts();
    } catch (error) {
      setCatalogError(
        error instanceof Error ? error.message : "Менюд нэмэхэд алдаа гарлаа",
      );
    } finally {
      setProductManagerSaving(false);
    }
  };

  const handleCreateMenuProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user.organizationId) {
      setCatalogError("Байгууллагын мэдээлэл олдсонгүй.");
      return;
    }

    const name = newProductName.trim();
    const price = Number(newProductPrice);
    const stock = Math.floor(Number(newProductStock || 0));
    if (!name) {
      setCatalogError("Хоолны нэр оруулна уу.");
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setCatalogError("Үнэ буруу байна.");
      return;
    }
    if (!Number.isFinite(stock) || stock < 0) {
      setCatalogError("Үлдэгдэл 0-ээс багагүй байх ёстой.");
      return;
    }

    if (cashierOnly) return;
    setProductManagerSaving(true);
    setCatalogError("");
    try {
      await createRestaurantMenuProduct({
        organizationId: user.organizationId,
        name,
        price,
        stock,
        menuCategory: menuProductCategory,
        kitchenStation: menuProductStation,
        preparationMinutes: readPreparationMinutes(),
        classificationCode: defaultMenuClassificationCode,
      });
      setNotice(`"${name}" шинээр үүсэж, рестораны менюд нэмэгдлээ.`);
      setProductManagerOpen(false);
      await loadMenu();
    } catch (error) {
      setCatalogError(
        error instanceof Error
          ? error.message
          : "Шинэ хоол үүсгэхэд алдаа гарлаа",
      );
    } finally {
      setProductManagerSaving(false);
    }
  };

  const openTableManager = () => {
    setTableManagerNotice("");
    setNewTableLabel("");
    setNewTableZone(selectedTable.zone || "Гол заал");
    setNewTableSeats("4");
    setTableCreateError("");
    setTableManagerOpen(true);
  };

  const handleCreateTable = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedRegister) {
      setTableCreateError("Ширээ нэмэхийн тулд POS register сонгоно уу.");
      return;
    }

    const label = newTableLabel.trim();
    const zone = newTableZone.trim() || "Гол заал";
    const seats = Number(newTableSeats);
    if (!label) {
      setTableCreateError("Ширээний нэр оруулна уу.");
      return;
    }
    if (!Number.isInteger(seats) || seats < 1 || seats > 99) {
      setTableCreateError("Суудлын тоо 1–99 хоорондох бүхэл тоо байна.");
      return;
    }

    setTableCreating(true);
    setTableCreateError("");
    try {
      const created = await createRestaurantDiningTable({
        branchId: selectedRegister.branchId,
        label,
        zone,
        seats,
      });
      const mapped = mapDiningTable(created);
      setDiningTables((current) => [...current, mapped]);
      setSelectedTableId(mapped.id);
      const qrToken = mapped.qrToken;
      if (qrToken) {
        setQrTokensByTableId((current) => ({
          ...current,
          [mapped.id]: qrToken,
        }));
      }
      setNewTableLabel("");
      setNewTableSeats("4");
      setTableManagerNotice(`Ширээ ${mapped.label} нэмэгдлээ.`);
      setNotice(`Ширээ ${mapped.label} нэмэгдлээ.`);
      void loadTables({ silent: true });
    } catch (error) {
      setTableCreateError(
        error instanceof Error ? error.message : "Ширээ нэмэхэд алдаа гарлаа",
      );
    } finally {
      setTableCreating(false);
    }
  };

  const handleRemoveTable = async () => {
    if (!tableToRemove || tableRemoving) return;
    setTableRemoving(true);
    setTableRemoveError("");
    try {
      await removeRestaurantDiningTable({
        branchId: tableToRemove.branchId,
        tableId: tableToRemove.id,
      });
      setDiningTables((current) =>
        current.filter((table) => table.id !== tableToRemove.id),
      );
      setSelectedTableId((current) =>
        current === tableToRemove.id ? "" : current,
      );
      setQrSelectedTableId((current) =>
        current === tableToRemove.id ? "" : current,
      );
      setQrTokensByTableId((current) => {
        const next = { ...current };
        delete next[tableToRemove.id];
        return next;
      });
      setTableManagerNotice(`Ширээ ${tableToRemove.label} хасагдлаа.`);
      setNotice(`Ширээ ${tableToRemove.label} хасагдлаа.`);
      setTableToRemove(null);
      void loadTables({ silent: true });
    } catch (error) {
      setTableRemoveError(
        error instanceof Error ? error.message : "Ширээ хасахад алдаа гарлаа",
      );
    } finally {
      setTableRemoving(false);
    }
  };

  const copyQrMenuUrl = async () => {
    if (!qrMenuUrl) return;
    try {
      await navigator.clipboard.writeText(qrMenuUrl);
      setNotice(`Ширээ ${qrSelectedTable.label} QR menu link хуулагдлаа.`);
    } catch {
      setQrError("Link хуулах боломжгүй байна. Доорх URL-г гараар хуулна уу.");
    }
  };

  const printQrMenu = () => {
    if (!qrMenuUrl || typeof document === "undefined") return;
    const qrSvgMarkup =
      qrPrintRef.current?.querySelector("svg")?.outerHTML || "";
    if (!qrSvgMarkup) {
      setQrError("QR бүрэн үүсээгүй байна. Дахин оролдоно уу.");
      return;
    }
    const qrInstruction = "QR уншуулан захиалгаа өгнө үү";

    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";

    const cleanup = () => {
      window.setTimeout(() => iframe.remove(), 800);
    };

    iframe.onload = () => {
      const printWindow = iframe.contentWindow;
      if (!printWindow) {
        cleanup();
        return;
      }
      window.setTimeout(() => {
        printWindow.focus();
        printWindow.print();
        cleanup();
      }, 80);
    };

    iframe.srcdoc = `<!doctype html>
      <html lang="mn">
        <head>
          <meta charset="utf-8" />
          <title>Table QR ${escapeReceiptHtml(qrSelectedTable.label)}</title>
          <style>
            @page { size: A4 portrait; margin: 12mm; }
            * { box-sizing: border-box; }
            body {
              margin: 0;
              color: #111827;
              background: #fff;
              font-family: "Segoe UI", Arial, Helvetica, sans-serif;
              text-align: center;
              min-height: calc(100vh - 24mm);
              display: flex;
              align-items: flex-start;
              justify-content: center;
              padding-top: 8mm;
            }
            .card {
              width: 82mm;
              border: 1.4pt solid #111827;
              border-radius: 14pt;
              padding: 8mm 7mm;
              display: flex;
              flex-direction: column;
              align-items: center;
              gap: 4mm;
              break-inside: avoid;
              page-break-inside: avoid;
            }
            p { margin: 0; line-height: 1.35; }
            .table { font-size: 27pt; font-weight: 800; line-height: 1; }
            .qr-note { max-width: 68mm; font-size: 14pt; font-weight: 700; line-height: 1.25; }
            .qr-box {
              display: flex;
              width: 58mm;
              height: 58mm;
              align-items: center;
              justify-content: center;
            }
            .qr-box svg {
              display: block;
              width: 58mm !important;
              height: 58mm !important;
            }
            .url { max-width: 68mm; overflow-wrap: anywhere; font-size: 6pt; color: #6b7280; }
          </style>
        </head>
        <body>
          <div class="card">
            <div class="table">${escapeReceiptHtml(qrSelectedTable.label)}</div>
            <p class="qr-note">${escapeReceiptHtml(qrInstruction)}</p>
            <div class="qr-box">${qrSvgMarkup}</div>
            <p class="url">${escapeReceiptHtml(qrMenuUrl)}</p>
          </div>
        </body>
      </html>`;

    document.body.appendChild(iframe);
  };

  const handleRegisterChange = (registerId: string) => {
    if (qpayPaymentActive) {
      setCheckoutError("Minu төлбөрийн цонх нээлттэй байна. Эхлээд хаана уу.");
      return;
    }
    if (shift?.registerId && shift.registerId !== registerId) {
      setSetupError(
        "Нээлттэй ээлжтэй үед өөр POS касс сонгох боломжгүй. Эхлээд ээлжээ хаана уу.",
      );
      return;
    }
    setSelectedRegisterId(registerId);
    setDiningTables([]);
    setSelectedTableId("");
    setTicketLines([]);
    setCheckoutError("");
    setNotice("");
    setCustomerDisplaySuccess(null);
    setCardMessage("");
    setCardSetupError("");
    setSelectedCreditBorrowerId("");
    setCreditSearch("");
    setCreditBorrowersError("");
    setQrSelectedTableId("");
    setQrTokensByTableId({});
    setQrError("");
    if (typeof window !== "undefined") {
      window.localStorage.setItem(REGISTER_STORAGE_KEY, registerId);
    }
  };

  const handleTableSelect = (table: DiningTable) => {
    if (
      ticketSaving ||
      kitchenSubmitting ||
      checkoutSubmitting ||
      clearSubmitting ||
      qpayPaymentActive
    )
      return;
    setSelectedTableId(table.id);
    setSelectedTicketId(table.currentTicket?.id ?? "");
    setTicketLines(mapTicketLines(table.currentTicket, menuItems));
    setOrderMode(table.currentTicket?.orderMode ?? "DINE_IN");
    setCheckoutError("");
    setNotice("");
    setCustomerDisplaySuccess(null);
    setSelectedCreditBorrowerId("");
    setCreditSearch("");
  };

  const handleOrderModeChange = async (mode: OrderMode) => {
    if (selectedTicketPaid || qpayPaymentActive) return;
    setOrderMode(mode);
    setCheckoutError("");
    setNotice("");
    if (ticketLines.length === 0 && !selectedTable.currentTicket) return;
    try {
      await persistTicketLines(ticketLines, mode);
    } catch {
      setOrderMode(selectedTable.currentTicket?.orderMode ?? "DINE_IN");
    }
  };

  const handleSendKitchen = async () => {
    if (!canSendKitchen || orderMode !== "DINE_IN") return;
    setKitchenSubmitting(true);
    setCheckoutError("");
    setNotice("");
    try {
      const savedTicket = await persistTicketLines(ticketLines);
      if (!savedTicket) {
        throw new Error("Гал тогоо руу илгээх ticket олдсонгүй.");
      }
      const result = await sendRestaurantTicketToKitchen(savedTicket.id);
      updateTableTicket(selectedTable.id, result.ticket);
      setTicketLines(mapTicketLines(result.ticket, menuItems));
      const kitchenTicketNumbers = (
        result.kitchenTickets?.length
          ? result.kitchenTickets
          : [result.kitchenTicket]
      )
        .map((ticket) => ticket.kitchenTicketNo)
        .join(", ");
      setNotice(`Гал тогоо руу илгээлээ: ${kitchenTicketNumbers}`);
    } catch (error) {
      setCheckoutError(
        error instanceof Error
          ? error.message
          : "Гал тогоо руу илгээхэд алдаа гарлаа",
      );
    } finally {
      setKitchenSubmitting(false);
    }
  };

  const handleOpenShift = async () => {
    if (!selectedRegister) return;
    const amount = Number(openingCash);
    if (!Number.isFinite(amount) || amount < 0) {
      setSetupError("Эхлэх бэлэн мөнгө 0 эсвэл түүнээс их байна.");
      return;
    }

    setShiftSubmitting(true);
    setSetupError("");
    try {
      const opened = await openRestaurantPosShift({
        branchId: selectedRegister.branchId,
        registerId: selectedRegister.id,
        openingCash: amount,
        source: "RESTAURANT",
      });
      setShift(opened);
      setShowOpenShift(false);
      setNotice("Кассын ээлж амжилттай нээгдлээ.");
    } catch (error) {
      setSetupError(
        error instanceof Error ? error.message : "Ээлж нээхэд алдаа гарлаа",
      );
    } finally {
      setShiftSubmitting(false);
    }
  };

  const handleCloseShift = async () => {
    if (!shift) return;
    if (diningTables.some((table) => table.currentTicket)) {
      setSetupError(
        "Чөлөөлөөгүй ширээний ticket байна. Ээлж хаахаас өмнө бүх төлбөрийг дуусгаад ширээг чөлөөлнө үү.",
      );
      return;
    }
    const activeCashCount = hasCountedCash ? countedCashItems : undefined;
    if (!activeCashCount && !closingCash.trim()) {
      setSetupError("Хаалтын бэлэн мөнгөний дүнг оруулна уу.");
      return;
    }
    const amount = activeCashCount ? countedCashTotal : Number(closingCash);
    if (!Number.isFinite(amount) || amount < 0) {
      setSetupError("Хаалтын бэлэн мөнгө 0 эсвэл түүнээс их байна.");
      return;
    }

    setShiftSubmitting(true);
    setSetupError("");
    try {
      const latestSummary = await refreshCashDrawerSummary();
      if (!latestSummary) {
        throw new Error("Хаалтын тооцоог шинэчилж чадсангүй.");
      }
      const latestDifference = roundMoney(amount - latestSummary.expectedCash);
      const confirmed = window.confirm(
        [
          "Ээлжийг хаах уу?",
          `Тооцоолсон бэлэн: ${formatMoney(latestSummary.expectedCash)}`,
          `Тоолсон бэлэн: ${formatMoney(amount)}`,
          `Зөрүү: ${formatMoney(latestDifference)}`,
        ].join("\n"),
      );
      if (!confirmed) return;
      await closeRestaurantPosShift({
        shiftId: shift.id,
        closingCash: amount,
        cashCount: activeCashCount,
        note: shiftNote.trim() || undefined,
      });
      setShift(null);
      setShowCloseShift(false);
      setClosingCash("");
      setCashCounts({});
      setDrawerSummary(null);
      setDrawerError("");
      setShiftNote("");
      setNotice("Кассын ээлж амжилттай хаагдлаа.");
      setShowOpenShift(false);
      setShowShiftHistory(true);
      void loadShiftHistory();
    } catch (error) {
      setSetupError(
        error instanceof Error ? error.message : "Ээлж хаахад алдаа гарлаа",
      );
    } finally {
      setShiftSubmitting(false);
    }
  };

  const updateRegisterInState = (updated: RestaurantPosRegister) => {
    setRegisters((current) =>
      current.map((register) =>
        register.id === updated.id ? { ...register, ...updated } : register,
      ),
    );
  };

  const handleConnectCardTerminal = async () => {
    if (!selectedRegister) {
      setCardSetupError("POS register сонгоно уу.");
      return;
    }

    setCardSetupSubmitting(true);
    setCardSetupError("");
    setCheckoutError("");
    try {
      const updated =
        cardSetupProvider === "ANDROID_PGW"
          ? await connectRestaurantCardTerminal({
              registerId: selectedRegister.id,
              providerType: "ANDROID_PGW",
              terminalBridgeUrl:
                cardSetupBridgeUrl.trim() || DEFAULT_ANDROID_PGW_BRIDGE_URL,
            })
          : await connectRestaurantCardTerminal({
              registerId: selectedRegister.id,
              providerType: "MINU_AGENT",
              cardTerminalId: cardSetupTerminalId.trim(),
              minuAgentUsername: cardSetupMinuUsername.trim() || undefined,
              minuAgentPassword: cardSetupMinuPassword.trim() || undefined,
              minuAgentBranchId: cardSetupMinuBranchId.trim() || undefined,
            });
      updateRegisterInState(updated);
      setCardSetupMinuPassword("");
      setShowCardTerminalSetup(false);
      setNotice(
        `${updated.cardProviderType || cardSetupProvider} terminal холбогдлоо.`,
      );
      setCardMessage("Картын terminal бэлэн боллоо.");
    } catch (error) {
      setCardSetupError(
        error instanceof Error
          ? error.message
          : "Terminal холбох үед алдаа гарлаа",
      );
    } finally {
      setCardSetupSubmitting(false);
    }
  };

  const releasePreviousCardPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedRegister || !cardTerminalBlock || terminalReleaseAttemptId !== cardTerminalBlock.attemptId ||
        releasingTerminal || cardProcessing || checkoutSubmitting) return;
    const form = event.currentTarget;
    const password = new FormData(form).get("cashierPassword");
    if (typeof password !== "string" || !password) return;

    form.reset();
    setReleasingTerminal(true);
    setCheckoutError("");
    setCardMessage("");
    try {
      await releaseRestaurantCardTerminal(selectedRegister.id, cardTerminalBlock.attemptId, password);
      setCardBlockState(current => current?.block?.attemptId === cardTerminalBlock.attemptId
        ? { registerId: selectedRegister.id, block: null }
        : current);
      setTerminalReleaseAttemptId(null);
      setCardMessage("Терминал чөлөөлөгдлөө. Шинэ захиалгын картын төлбөр эхлүүлэх боломжтой.");
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : "Терминалыг чөлөөлж чадсангүй.");
    } finally {
      setCardBlockRevision(revision => revision + 1);
      setReleasingTerminal(false);
    }
  };

  const authorizeCardPayment = async (
    amount: number,
    saleIdentity?: { clientSaleId: string; restaurantTicketId: string },
  ): Promise<CardAttempt> => {
    const organizationId = user.organizationId;
    if (!selectedRegister || !organizationId) {
      throw new Error("POS register шаардлагатай.");
    }
    const provider = getEffectiveCardProvider(selectedRegister);

    const run: CardPaymentRun = {
      abortController: new AbortController(),
      cancelled: false,
    };
    cardPaymentRunRef.current?.abortController.abort();
    if (cardPaymentRunRef.current) {
      cardPaymentRunRef.current.cancelled = true;
    }
    cardPaymentRunRef.current = run;

    const isCancelled = () =>
      run.cancelled || cardPaymentRunRef.current !== run;
    const terminalId = selectedRegister.cardTerminalId || "terminal-1";
    const useClientBridge =
      cardTerminalReady &&
      provider === "ANDROID_PGW" &&
      Boolean(selectedRegister.terminalBridgeUrl);
    const shouldSendBridgeUrl =
      cardTerminalReady &&
      Boolean(selectedRegister.terminalBridgeUrl) &&
      provider !== "MINU_AGENT" &&
      provider !== "PUSH_ECR";
    const cardProcessingMessage = !cardTerminalReady
      ? "Картын төлбөр manual-аар бүртгэгдэж байна..."
      : provider === "ANDROID_PGW"
        ? "Android PGW terminal руу төлбөр илгээж байна..."
        : `${provider} terminal дээр карт уншуулна уу...`;

    setCardProcessing(true);
    setCardMessage(cardProcessingMessage);

    try {
      const minuDeadline = provider === "MINU_AGENT" && saleIdentity ? Date.now() + MINU_CARD_WAIT_MS : null;
      const authorize = (signal: AbortSignal) => createRestaurantCardAttempt({
        signal,
        ...(provider === "MINU_AGENT" && saleIdentity ? { saleIdentity } : {}),
        amount,
        terminalId,
        bridgeUrl: shouldSendBridgeUrl
          ? selectedRegister.terminalBridgeUrl
          : null,
        registerId: selectedRegister.id,
        organizationId,
        clientBridge: useClientBridge,
        standaloneCard: !cardTerminalReady,
      });
      const attempt = minuDeadline === null
        ? await authorize(run.abortController.signal)
        : await withCardPaymentDeadline(authorize, minuDeadline, run.abortController.signal);
      if (isCancelled()) throw new Error("Картын төлбөр цуцлагдлаа.");

      let approvedAttempt = attempt;
      if (useClientBridge) {
        try {
          const bridgeResult = await chargeRestaurantClientBridge({
            bridgeUrl: selectedRegister.terminalBridgeUrl!,
            attemptId: attempt.attemptId,
            amount,
            terminalId,
            signal: run.abortController.signal,
          });
          if (isCancelled()) throw new Error("Картын төлбөр цуцлагдлаа.");
          approvedAttempt = await submitRestaurantClientBridgeResult({
            attemptId: attempt.attemptId,
            result: bridgeResult,
          });
        } catch (bridgeError) {
          if (isCancelled()) throw bridgeError;
          const message =
            bridgeError instanceof Error
              ? bridgeError.message
              : "Картын terminal холболтын алдаа гарлаа";
          approvedAttempt = await submitRestaurantClientBridgeResult({
            attemptId: attempt.attemptId,
            result: { status: "FAILED", message },
          }).catch(() => ({ ...attempt, status: "FAILED" as const, message }));
        }
      } else if (minuDeadline !== null) {
        approvedAttempt = await waitForMinuCardPayment({
          attempt, deadline: minuDeadline, signal: run.abortController.signal, getStatus: getRestaurantCardAttemptStatus,
        });
      } else {
        const maxPolls = terminalNeedsWaitingOverlay(provider) ? 150 : 8;
        for (let index = 0; index < maxPolls; index += 1) {
          if (isCancelled()) throw new Error("Картын төлбөр цуцлагдлаа.");
          if (approvedAttempt.status === "APPROVED") break;
          if (
            approvedAttempt.status === "DECLINED" ||
            approvedAttempt.status === "FAILED"
          ) {
            break;
          }
          await new Promise((resolve) => window.setTimeout(resolve, 800));
          approvedAttempt = await getRestaurantCardAttemptStatus(
            attempt.attemptId,
          );
        }
      }

      if (approvedAttempt.status !== "APPROVED") {
        throw new Error(
          approvedAttempt.message ||
            (approvedAttempt.status === "PENDING"
              ? "Terminal төлбөр баталгаажаагүй байна."
              : "Картын төлбөр амжилтгүй боллоо."),
        );
      }

      setCardMessage("Картын төлбөр амжилттай баталгаажлаа.");
      return approvedAttempt;
    } finally {
      if (cardPaymentRunRef.current === run) {
        cardPaymentRunRef.current = null;
      }
      setCardProcessing(false);
    }
  };

  const handleCheckout = async () => {
    if (employeePricingEnabled && employeePhone && (!employeeDiscount || employeeNeedsCheck || employeeDiscountLoading)) return;
    if (checkoutMethod === "CARD" && (cardTerminalBlock || releasingTerminal)) return;
    if (!selectedRegister || !shift || !user.organizationId) {
      setCheckoutError("POS register болон нээлттэй ээлж шаардлагатай.");
      return;
    }
    if (!shiftMatchesRegister) {
      setCheckoutError("Нээлттэй ээлж сонгосон POS касстай таарахгүй байна.");
      return;
    }
    if (checkoutMethod === "CREDIT" && (!selectedCreditBorrower || !registeredCreditUser)) {
      setCheckoutError(
        "Зээлдэгчээ сонгоод MGL бүртгэлийг нь утсаар шалгана уу.",
      );
      return;
    }
    if (qpayPending) {
      setCheckoutError("Minu төлбөр хүлээгдэж байна.");
      return;
    }
    if (ticketLines.some((line) => line.qty > line.available)) {
      setCheckoutError("Зарим хоолны үлдэгдэл хүрэлцэхгүй байна.");
      return;
    }
    setCheckoutSubmitting(true);
    setCheckoutError("");
    setNotice("");
    setCustomerDisplaySuccess(null);
    setQpayMessage("");
    try {
      const ebarimtBuyer: EbarimtBuyer =
        checkoutMethod === "CREDIT"
          ? { type: "B2C" }
          : await resolveEbarimtBuyer();
      const checkoutEmployeeDiscount = employeeDiscount
        ? await resolveEmployeeDiscount(employeeDiscount.phone)
        : null;
      if (checkoutEmployeeDiscount) {
        setEmployeeDiscount(checkoutEmployeeDiscount);
        setEmployeePhone(checkoutEmployeeDiscount.phone);
      }
      if (employeePricesChanged(employeeDiscount, checkoutEmployeeDiscount, ticketLines.map((line) => line.id))) {
        throw new Error("Ажилтны үнэ шинэчлэгдлээ. Шинэ дүнг шалгаад төлбөрөө баталгаажуулна уу.");
      }
      const checkoutTotal = total;
      const savedTicket = await persistTicketLines(ticketLines, orderMode, employeePricingSelection(checkoutEmployeeDiscount));
      if (!savedTicket) {
        throw new Error("Төлбөр хийх ticket олдсонгүй.");
      }

      const saleNote = buildSaleNote(
        ticketLines,
        orderMode,
        selectedTable.label,
      );

      if (checkoutMethod === "QPAY") {
        const invoice = await createRestaurantQPayInvoice({
          amount: checkoutTotal,
          registerId: selectedRegister.id,
          organizationId: user.organizationId,
        });
        qpayFinalizedInvoiceRef.current = null;
        setPaymentDialogOpen(false);
        setQpayCheckout({
          invoice,
          ticket: savedTicket,
          amount: checkoutTotal,
          note: saleNote,
          lines: saleLines,
          orderMode,
          tableLabel: selectedTable.label,
          ebarimtBuyer,
          discountProfile: checkoutEmployeeDiscount,
        });
        setQpayMessage("Minu QR уншуулж төлбөрөө төлнө үү.");
        return;
      }

      if (checkoutMethod === "CARD") {
        const clientSaleId = createClientSaleId();
        const cardAttempt = await authorizeCardPayment(checkoutTotal, {
          clientSaleId, restaurantTicketId: savedTicket.id,
        });
        const receipt = await createRestaurantCardSale({
          shiftId: shift.id,
          branchId: selectedRegister.branchId,
          registerId: selectedRegister.id,
          organizationId: user.organizationId,
          restaurantTicketId: savedTicket.id,
          clientSaleId,
          total: checkoutTotal,
          regularCustomerPhone: checkoutEmployeeDiscount?.phone,
          employeePriceQuoteId: savedTicket.employeePriceQuoteId,
          note: saleNote,
          lines: saleLines,
          cardAttemptId: cardAttempt.attemptId,
          cardTransactionId: cardAttempt.transactionId,
        });
        await completePaidSale(
          receipt,
          savedTicket,
          orderMode,
          selectedTable.label,
          ebarimtBuyer,
        );
        return;
      }

      if (checkoutMethod === "CREDIT") {
        if (!selectedCreditBorrower) {
          throw new Error("Зээлээр бүртгэх зээлдэгч сонгогдоогүй байна.");
        }

        const receipt = await createRestaurantCreditSale({
          shiftId: shift.id,
          branchId: selectedRegister.branchId,
          registerId: selectedRegister.id,
          organizationId: user.organizationId,
          restaurantTicketId: savedTicket.id,
          clientSaleId: createClientSaleId(),
          total: checkoutTotal,
          regularCustomerPhone: checkoutEmployeeDiscount?.phone,
          employeePriceQuoteId: savedTicket.employeePriceQuoteId,
          note: saleNote,
          lines: saleLines,
          credit: buildCreditPaymentMeta(selectedCreditBorrower, checkoutTotal),
        });
        setSelectedCreditBorrowerId("");
        registeredCreditLookup.invalidate();
        setCreditNote("");
        void loadCreditBorrowers();
        void loadCreditSales();
        await completePaidSale(
          receipt,
          savedTicket,
          orderMode,
          selectedTable.label,
          ebarimtBuyer,
        );
        return;
      }

      const receipt = await createRestaurantCashSale({
        shiftId: shift.id,
        branchId: selectedRegister.branchId,
        registerId: selectedRegister.id,
        organizationId: user.organizationId,
        restaurantTicketId: savedTicket.id,
        clientSaleId: createClientSaleId(),
        total: checkoutTotal,
        regularCustomerPhone: checkoutEmployeeDiscount?.phone,
        employeePriceQuoteId: savedTicket.employeePriceQuoteId,
        note: saleNote,
        lines: saleLines,
      });
      await completePaidSale(
        receipt,
        savedTicket,
        orderMode,
        selectedTable.label,
        ebarimtBuyer,
      );
    } catch (error) {
      if (checkoutMethod === "CARD" && effectiveCardProvider === "MINU_AGENT") {
        const result = await getDeferredRestaurantCards(selectedRegister.id).catch(() => null);
        if (result?.terminalBlock) {
          setCardBlockState({ registerId: selectedRegister.id, block: result.terminalBlock });
          setCardMessage("");
          setCardBlockRevision(revision => revision + 1);
          return;
        }
      }
      setCheckoutError(
        error instanceof Error
          ? error.message
          : "Борлуулалт бүртгэхэд алдаа гарлаа",
      );
    } finally {
      setCheckoutSubmitting(false);
    }
  };

  const handlePayCreditCash = async (credit: RestaurantCreditSale) => {
    if (!shift || !selectedRegister || !shiftMatchesRegister) {
      setCreditSalesError(
        "Зээлийн төлөлт авахын тулд энэ рестораны кассын ээлж нээлттэй байх ёстой.",
      );
      return;
    }

    const dueAmount = Number(credit.totalDue || 0);
    if (!Number.isFinite(dueAmount) || dueAmount <= 0) {
      setCreditSalesError("Зээлийн төлөх дүн буруу байна.");
      return;
    }

    setCreditRepaymentId(credit.id);
    setCreditRepaymentMessage("");
    setCreditSalesError("");
    try {
      await payRestaurantCreditSale({
        creditSaleId: credit.id,
        amount: dueAmount,
        paymentMethod: "CASH",
        shiftId: shift.id,
        note: `Restaurant credit repayment ${credit.receiptNo}`,
      });
      void refreshCashDrawerSummary();
      setCreditSales((current) =>
        current.filter((item) => item.id !== credit.id),
      );
      setCreditRepaymentMessage(
        `${credit.borrowerName} зээлийн төлөлт ${formatMoney(dueAmount)} амжилттай бүртгэгдлээ.`,
      );
      setNotice(
        `${credit.borrowerName} зээлийн төлөлт ${formatMoney(dueAmount)} амжилттай бүртгэгдлээ.`,
      );
      void loadCreditSales();
    } catch (error) {
      setCreditSalesError(
        error instanceof Error
          ? error.message
          : "Зээлийн төлөлт бүртгэхэд алдаа гарлаа",
      );
    } finally {
      setCreditRepaymentId("");
    }
  };

  const handleStartCreditQPay = async (credit: RestaurantCreditSale) => {
    if (!selectedRegister || !user.organizationId) {
      setCreditSalesError(
        "Minu төлөлт үүсгэхийн тулд POS register сонгогдсон байх ёстой.",
      );
      return;
    }
    if (qpayPaymentActive || creditQPayRepayment) {
      setCreditSalesError("Өөр Minu төлбөр нээлттэй байна. Эхлээд хаана уу.");
      return;
    }

    const dueAmount = Number(credit.totalDue || 0);
    if (!Number.isFinite(dueAmount) || dueAmount <= 0) {
      setCreditSalesError("Зээлийн төлөх дүн буруу байна.");
      return;
    }

    setCreditRepaymentId(credit.id);
    setCreditRepaymentMessage("");
    setCreditQPayMessage("");
    setCreditSalesError("");
    try {
      const invoice = await createRestaurantQPayInvoice({
        amount: dueAmount,
        registerId: selectedRegister.id,
        organizationId: user.organizationId,
      });
      creditQPayFinalizedInvoiceRef.current = null;
      setCreditQPayRepayment({
        credit,
        credits: [credit],
        invoice,
        amount: dueAmount,
        note: `Restaurant credit Minu repayment ${credit.receiptNo}`,
      });
      setCreditQPayMessage("Minu QR уншуулж зээлийн төлбөрөө төлнө үү.");
    } catch (error) {
      setCreditSalesError(
        error instanceof Error
          ? error.message
          : "Minu төлөлт үүсгэхэд алдаа гарлаа",
      );
    } finally {
      setCreditRepaymentId("");
    }
  };

  const handlePayCreditCard = async (credit: RestaurantCreditSale) => {
    if (!selectedRegister || !user.organizationId) {
      setCreditSalesError(
        "Картын төлөлт авахын тулд POS register сонгогдсон байх ёстой.",
      );
      return;
    }
    if (qpayPaymentActive || creditQPayRepayment) {
      setCreditSalesError("Өөр төлбөр нээлттэй байна. Эхлээд хаана уу.");
      return;
    }

    const dueAmount = Number(credit.totalDue || 0);
    if (!Number.isFinite(dueAmount) || dueAmount <= 0) {
      setCreditSalesError("Зээлийн төлөх дүн буруу байна.");
      return;
    }

    setCreditRepaymentId(credit.id);
    setCreditRepaymentMessage("");
    setCreditSalesError("");
    try {
      const attempt = await authorizeCardPayment(dueAmount);
      await payRestaurantCreditSale({
        creditSaleId: credit.id,
        amount: dueAmount,
        paymentMethod: "CARD",
        cardAttemptId: attempt.attemptId,
        note: `Restaurant credit card repayment ${credit.receiptNo}`,
      });
      setCreditSales((current) =>
        current.filter((item) => item.id !== credit.id),
      );
      setCreditRepaymentMessage(
        `${credit.borrowerName} зээлийн картын төлөлт ${formatMoney(dueAmount)} амжилттай бүртгэгдлээ.`,
      );
      setNotice(
        `${credit.borrowerName} зээлийн картын төлөлт ${formatMoney(dueAmount)} амжилттай бүртгэгдлээ.`,
      );
      void loadCreditSales();
    } catch (error) {
      setCreditSalesError(
        error instanceof Error
          ? error.message
          : "Картын зээлийн төлөлт бүртгэхэд алдаа гарлаа",
      );
    } finally {
      setCreditRepaymentId("");
    }
  };

  const handlePayCreditGroupCash = async (group: RestaurantCreditSaleGroup) => {
    if (!shift || !selectedRegister || !shiftMatchesRegister) {
      setCreditSalesError(
        "Нийт зээлийн төлөлт авахын тулд энэ рестораны кассын ээлж нээлттэй байх ёстой.",
      );
      return;
    }
    if (group.credits.length < 2) {
      setCreditSalesError("Нийт төлөхөд 2 буюу түүнээс олон зээл хэрэгтэй.");
      return;
    }
    const dueAmount = roundMoney(group.totalDue);
    if (!Number.isFinite(dueAmount) || dueAmount <= 0) {
      setCreditSalesError("Нийт төлөх дүн буруу байна.");
      return;
    }

    setCreditRepaymentId(`group:${group.key}`);
    setCreditRepaymentMessage("");
    setCreditSalesError("");
    try {
      await payRestaurantCreditSalesBulk({
        creditSaleIds: group.credits.map((credit) => credit.id),
        amount: dueAmount,
        paymentMethod: "CASH",
        shiftId: shift.id,
        note: `Restaurant bulk credit cash repayment ${group.borrowerName}`,
      });
      void refreshCashDrawerSummary();
      const paidCreditIds = new Set(group.credits.map((credit) => credit.id));
      setCreditSales((current) =>
        current.filter((item) => !paidCreditIds.has(item.id)),
      );
      setCreditRepaymentMessage(
        `${group.borrowerName} нийт ${group.credits.length} зээлийн бэлэн төлөлт ${formatMoney(dueAmount)} амжилттай бүртгэгдлээ.`,
      );
      setNotice(
        `${group.borrowerName} нийт ${group.credits.length} зээлийн бэлэн төлөлт ${formatMoney(dueAmount)} амжилттай бүртгэгдлээ.`,
      );
      void loadCreditSales();
    } catch (error) {
      setCreditSalesError(
        error instanceof Error
          ? error.message
          : "Нийт зээлийн төлөлт бүртгэхэд алдаа гарлаа",
      );
    } finally {
      setCreditRepaymentId("");
    }
  };

  const handlePayCreditGroupCard = async (group: RestaurantCreditSaleGroup) => {
    if (!selectedRegister || !user.organizationId) {
      setCreditSalesError(
        "Картын төлөлт авахын тулд POS register сонгогдсон байх ёстой.",
      );
      return;
    }
    if (group.credits.length < 2) {
      setCreditSalesError("Нийт төлөхөд 2 буюу түүнээс олон зээл хэрэгтэй.");
      return;
    }
    if (qpayPaymentActive || creditQPayRepayment) {
      setCreditSalesError("Өөр төлбөр нээлттэй байна. Эхлээд хаана уу.");
      return;
    }

    const dueAmount = roundMoney(group.totalDue);
    if (!Number.isFinite(dueAmount) || dueAmount <= 0) {
      setCreditSalesError("Нийт төлөх дүн буруу байна.");
      return;
    }

    setCreditRepaymentId(`group:${group.key}`);
    setCreditRepaymentMessage("");
    setCreditSalesError("");
    try {
      const attempt = await authorizeCardPayment(dueAmount);
      await payRestaurantCreditSalesBulk({
        creditSaleIds: group.credits.map((credit) => credit.id),
        amount: dueAmount,
        paymentMethod: "CARD",
        cardAttemptId: attempt.attemptId,
        note: `Restaurant bulk credit card repayment ${group.borrowerName}`,
      });
      const paidCreditIds = new Set(group.credits.map((credit) => credit.id));
      setCreditSales((current) =>
        current.filter((item) => !paidCreditIds.has(item.id)),
      );
      setCreditRepaymentMessage(
        `${group.borrowerName} нийт ${group.credits.length} зээлийн картын төлөлт ${formatMoney(dueAmount)} амжилттай бүртгэгдлээ.`,
      );
      setNotice(
        `${group.borrowerName} нийт ${group.credits.length} зээлийн картын төлөлт ${formatMoney(dueAmount)} амжилттай бүртгэгдлээ.`,
      );
      void loadCreditSales();
    } catch (error) {
      setCreditSalesError(
        error instanceof Error
          ? error.message
          : "Картын нийт зээлийн төлөлт бүртгэхэд алдаа гарлаа",
      );
    } finally {
      setCreditRepaymentId("");
    }
  };

  const handleStartCreditGroupQPay = async (
    group: RestaurantCreditSaleGroup,
  ) => {
    if (!selectedRegister || !user.organizationId) {
      setCreditSalesError(
        "Minu төлөлт үүсгэхийн тулд POS register сонгогдсон байх ёстой.",
      );
      return;
    }
    if (group.credits.length < 2) {
      setCreditSalesError("Нийт төлөхөд 2 буюу түүнээс олон зээл хэрэгтэй.");
      return;
    }
    if (qpayPaymentActive || creditQPayRepayment) {
      setCreditSalesError("Өөр Minu төлбөр нээлттэй байна. Эхлээд хаана уу.");
      return;
    }

    const dueAmount = roundMoney(group.totalDue);
    if (!Number.isFinite(dueAmount) || dueAmount <= 0) {
      setCreditSalesError("Нийт төлөх дүн буруу байна.");
      return;
    }

    setCreditRepaymentId(`group:${group.key}`);
    setCreditRepaymentMessage("");
    setCreditQPayMessage("");
    setCreditSalesError("");
    try {
      const invoice = await createRestaurantQPayInvoice({
        amount: dueAmount,
        registerId: selectedRegister.id,
        organizationId: user.organizationId,
      });
      creditQPayFinalizedInvoiceRef.current = null;
      setCreditQPayRepayment({
        credit: group.credits[0]!,
        credits: group.credits,
        invoice,
        amount: dueAmount,
        note: `Restaurant bulk credit Minu repayment ${group.borrowerName}`,
      });
      setCreditQPayMessage("Minu QR уншуулж нийт зээлийн төлбөрөө төлнө үү.");
    } catch (error) {
      setCreditSalesError(
        error instanceof Error
          ? error.message
          : "Minu нийт төлөлт үүсгэхэд алдаа гарлаа",
      );
    } finally {
      setCreditRepaymentId("");
    }
  };

  const finalizeCreditQPayRepayment = async (
    repayment: PendingCreditQPayRepayment,
    paidInvoice: RestaurantPosQPayInvoice,
  ) => {
    if (creditQPayFinalizing) return;

    setCreditQPayFinalizing(true);
    setCreditQPayMessage("Minu төлбөр баталгаажлаа. Зээлийг хааж байна...");
    try {
      if (repayment.credits.length > 1) {
        await payRestaurantCreditSalesBulk({
          creditSaleIds: repayment.credits.map((credit) => credit.id),
          amount: repayment.amount,
          paymentMethod: "QPAY",
          qpayInvoiceId: paidInvoice.invoiceId,
          note: repayment.note,
        });
      } else {
        await payRestaurantCreditSale({
          creditSaleId: repayment.credit.id,
          amount: repayment.amount,
          paymentMethod: "QPAY",
          qpayInvoiceId: paidInvoice.invoiceId,
          note: repayment.note,
        });
      }
      const paidCreditIds = new Set(
        repayment.credits.map((credit) => credit.id),
      );
      setCreditSales((current) =>
        current.filter((item) => !paidCreditIds.has(item.id)),
      );
      setCreditQPayRepayment(null);
      setCreditQPayMessage("");
      const repaymentLabel =
        repayment.credits.length > 1
          ? `${repayment.credit.borrowerName} нийт ${repayment.credits.length} зээл`
          : `${repayment.credit.borrowerName} зээлийн`;
      setCreditRepaymentMessage(
        `${repaymentLabel} Minu төлөлт ${formatMoney(repayment.amount)} амжилттай бүртгэгдлээ.`,
      );
      setNotice(
        `${repaymentLabel} Minu төлөлт ${formatMoney(repayment.amount)} амжилттай бүртгэгдлээ.`,
      );
      void loadCreditSales();
    } catch (error) {
      setCreditQPayMessage(
        error instanceof Error
          ? error.message
          : "Minu зээлийн төлөлт бүртгэхэд алдаа гарлаа",
      );
    } finally {
      setCreditQPayFinalizing(false);
    }
  };

  const checkCreditQPayRepaymentStatus = async (
    repayment: PendingCreditQPayRepayment,
    options?: { silent?: boolean },
  ) => {
    if (!options?.silent) {
      setCreditQPayChecking(true);
    }
    try {
      const status = await getRestaurantQPayInvoiceStatus(
        repayment.invoice.invoiceId,
      );
      const nextInvoice: RestaurantPosQPayInvoice = {
        ...repayment.invoice,
        ...status,
        qrImage: status.qrImage || repayment.invoice.qrImage,
        deepLinks: status.deepLinks || repayment.invoice.deepLinks,
      };

      setCreditQPayRepayment((current) =>
        current?.invoice.invoiceId === repayment.invoice.invoiceId
          ? { ...current, invoice: nextInvoice }
          : current,
      );

      if (nextInvoice.status === "PAID") {
        setCreditQPayMessage("Minu төлбөр баталгаажлаа.");
        if (creditQPayFinalizedInvoiceRef.current !== nextInvoice.invoiceId) {
          creditQPayFinalizedInvoiceRef.current = nextInvoice.invoiceId;
          await finalizeCreditQPayRepayment(repayment, nextInvoice);
        }
      } else if (nextInvoice.status === "EXPIRED") {
        setCreditQPayMessage(
          "Minu invoice хугацаа дууссан байна. Дахин Minu үүсгэнэ үү.",
        );
      } else {
        setCreditQPayMessage("Minu төлбөр хүлээгдэж байна...");
      }
    } catch (error) {
      if (!options?.silent) {
        setCreditQPayMessage(
          error instanceof Error
            ? error.message
            : "Minu төлбөр шалгахад алдаа гарлаа",
        );
      }
    } finally {
      if (!options?.silent) {
        setCreditQPayChecking(false);
      }
    }
  };

  useEffect(() => {
    if (
      !creditQPayRepayment ||
      creditQPayRepayment.invoice.status !== "PENDING"
    )
      return;
    const repayment = creditQPayRepayment;
    const timer = window.setInterval(() => {
      void checkCreditQPayRepaymentStatus(repayment, { silent: true });
    }, 2_500);
    return () => window.clearInterval(timer);
  }, [
    creditQPayRepayment?.invoice.invoiceId,
    creditQPayRepayment?.invoice.status,
  ]);

  const checkQPayCheckoutStatus = async (
    checkout: PendingQPayCheckout,
    options?: { silent?: boolean },
  ) => {
    if (!options?.silent) {
      setQpayChecking(true);
    }
    try {
      const status = await getRestaurantQPayInvoiceStatus(
        checkout.invoice.invoiceId,
      );
      const nextInvoice: RestaurantPosQPayInvoice = {
        ...checkout.invoice,
        ...status,
        qrImage: status.qrImage || checkout.invoice.qrImage,
        deepLinks: status.deepLinks || checkout.invoice.deepLinks,
      };

      setQpayCheckout((current) =>
        current?.invoice.invoiceId === checkout.invoice.invoiceId
          ? { ...current, invoice: nextInvoice }
          : current,
      );

      if (nextInvoice.status === "PAID") {
        setQpayMessage("Minu төлбөр баталгаажлаа.");
        if (qpayFinalizedInvoiceRef.current !== nextInvoice.invoiceId) {
          qpayFinalizedInvoiceRef.current = nextInvoice.invoiceId;
          await finalizeQPayCheckout(checkout, nextInvoice);
        }
      } else if (nextInvoice.status === "EXPIRED") {
        setQpayMessage("Minu invoice хугацаа дууссан байна. Дахин үүсгэнэ үү.");
      } else {
        setQpayMessage("Minu төлбөр хүлээгдэж байна...");
      }
    } catch (error) {
      if (!options?.silent) {
        setQpayMessage(
          error instanceof Error
            ? error.message
            : "Minu төлбөр шалгахад алдаа гарлаа",
        );
      }
    } finally {
      if (!options?.silent) {
        setQpayChecking(false);
      }
    }
  };

  useEffect(() => {
    if (!qpayCheckout || qpayCheckout.invoice.status !== "PENDING") return;
    const checkout = qpayCheckout;
    const timer = window.setInterval(() => {
      void checkQPayCheckoutStatus(checkout, { silent: true });
    }, 2_500);
    return () => window.clearInterval(timer);
  }, [qpayCheckout?.invoice.invoiceId, qpayCheckout?.invoice.status]);

  const handleClearTable = async (options?: { forceCancel?: boolean }) => {
    if (
      !selectedRegister ||
      !selectedTable.id ||
      (!selectedTicketPaid && !options?.forceCancel)
    )
      return;

    setClearSubmitting(true);
    setCheckoutError("");
    setNotice("");
    try {
      const table = await clearRestaurantDiningTable({
        branchId: selectedRegister.branchId,
        tableId: selectedTable.id,
        forceCancel: options?.forceCancel,
      });
      setDiningTables((current) =>
        current.map((item) =>
          item.id === table.id ? mapDiningTable(table) : item,
        ),
      );
      setPaymentDialogOpen(false);
      setTicketLines([]);
      setOrderMode("DINE_IN");
      setCustomerDisplaySuccess(null);
      setNotice(
        options?.forceCancel
          ? `Ширээ ${table.label} дээрх ticket цуцлагдаж, ширээ сул боллоо.`
          : `Ширээ ${table.label} чөлөөлөгдлөө.`,
      );
      void loadTables({ silent: true });
    } catch (error) {
      setCheckoutError(
        error instanceof Error
          ? error.message
          : "Ширээ чөлөөлөхөд алдаа гарлаа",
      );
    } finally {
      setClearSubmitting(false);
    }
  };

  const addItem = async (item: MenuItem) => {
    if (
      !selectedTable.id ||
      ticketSaving ||
      Boolean(cancellingLineId) ||
      selectedTicketPaid ||
      qpayPaymentActive
    )
      return;
    const existing = ticketLines.find((line) => line.id === item.id);
    if (existing && existing.qty >= item.available) {
      setNotice(`"${item.name}" хоолны үлдэгдэл хүрэлцэхгүй байна.`);
      return;
    }

    setCustomerDisplaySuccess(null);

    const nextLines = existing
      ? ticketLines.map((line) =>
          line.id === item.id ? { ...line, qty: line.qty + 1 } : line,
        )
      : [
          ...ticketLines,
          {
            id: item.id,
            name: item.name,
            price: item.price,
            qty: 1,
            sentQty: 0,
            applyDiscount: false,
            discountPercent: 0,
            note: "",
            available: item.available,
            taxRate: item.taxRate,
            discountEligible: item.discountEligible,
            tone: item.tone,
            imageUrl: item.imageUrl,
          },
        ];
    try {
      await persistTicketLines(nextLines);
    } catch {
      // Error state and server reload are handled by persistTicketLines.
    }
  };

  const changeQty = async (lineId: string, delta: number) => {
    if (
      ticketSaving ||
      Boolean(cancellingLineId) ||
      selectedTicketPaid ||
      qpayPaymentActive
    )
      return;
    const target = ticketLines.find((line) => line.id === lineId);
    if (target && target.qty + delta > target.available) {
      setNotice(`"${target.name}" хоолны үлдэгдэл хүрэлцэхгүй байна.`);
      return;
    }
    if (target && target.qty + delta < target.sentQty) {
      setNotice(
        `"${target.name}" гал тогоонд ${target.sentQty}ш илгээгдсэн тул түүнээс багасгах боломжгүй.`,
      );
      return;
    }

    setCustomerDisplaySuccess(null);

    const nextLines = ticketLines
      .map((line) => {
        if (line.id !== lineId) return line;
        return { ...line, qty: Math.max(0, line.qty + delta) };
      })
      .filter((line) => line.qty > 0);
    try {
      await persistTicketLines(nextLines);
    } catch {
      // Error state and server reload are handled by persistTicketLines.
    }
  };

  const removeLine = async (lineId: string) => {
    if (
      ticketSaving ||
      Boolean(cancellingLineId) ||
      selectedTicketPaid ||
      qpayPaymentActive
    )
      return;
    const target = ticketLines.find((line) => line.id === lineId);
    if (!target) return;

    if (target.sentQty > 0) {
      if (
        !selectedRegister ||
        !selectedTable.currentTicket?.id ||
        !target.ticketItemId
      ) {
        return;
      }

      setCancellingLineId(lineId);
      setCustomerDisplaySuccess(null);
      setCheckoutError("");
      setNotice("");
      try {
        const ticket = await cancelRestaurantTicketItem({
          branchId: selectedRegister.branchId,
          ticketId: selectedTable.currentTicket.id,
          itemId: target.ticketItemId,
        });
        updateTableTicket(selectedTable.id, ticket);
        setTicketLines(mapTicketLines(ticket, menuItems));
        setNotice(
          ticket
            ? `"${target.name}" цуцлагдлаа. Гал тогооны дэлгэц шинэчлэгдэнэ.`
            : `"${target.name}" цуцлагдаж, ширээ сул боллоо.`,
        );
        void loadTables({ silent: true });
      } catch (error) {
        setCheckoutError(
          error instanceof Error ? error.message : "Хоол цуцлахад алдаа гарлаа",
        );
        await loadTables({ silent: true });
      } finally {
        setCancellingLineId("");
      }
      return;
    }

    const nextLines = ticketLines.filter((line) => line.id !== lineId);
    setCustomerDisplaySuccess(null);
    try {
      await persistTicketLines(nextLines);
    } catch {
      // Error state and server reload are handled by persistTicketLines.
    }
  };

  const updateNote = (lineId: string, note: string) => {
    if (selectedTicketPaid || qpayPaymentActive || Boolean(cancellingLineId))
      return;
    setTicketLines((current) =>
      current.map((line) => (line.id === lineId ? { ...line, note } : line)),
    );
  };

  const saveCurrentNotes = async () => {
    if (
      ticketSaving ||
      Boolean(cancellingLineId) ||
      selectedTicketPaid ||
      qpayPaymentActive ||
      ticketLines.length === 0
    )
      return;
    try {
      await persistTicketLines(ticketLines);
    } catch {
      // Error state and server reload are handled by persistTicketLines.
    }
  };

  const openCustomerDisplay = () => {
    if (typeof window === "undefined") return;
    window.open(
      "/restaurant-customer-display",
      "mgl-restaurant-customer-display",
      "width=1180,height=760,noopener,noreferrer",
    );
  };

  return (
    <section className={`${workspaceStyles.workspace} relative bg-[#051424] text-slate-100 shadow-2xl shadow-slate-950/20`}>
      <div className={`${workspaceStyles.grid} bg-[#051424]`}>
        <main className={workspaceStyles.catalog}>
          <header className="shrink-0 rounded-xl border border-[#273647] bg-[#010f1f] p-3 shadow-[0_18px_60px_rgba(0,0,0,0.28)]">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3">
                <Link
                  href={cashierOnly ? "/dashboard/supply" : "/dashboard"}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#3d484f] bg-[#122131] text-[#bcc8d1] transition hover:border-[#75d1ff]/60 hover:text-white"
                  aria-label={cashierOnly ? "Нэгдсэн бараа" : "Буцах"}
                  title={cashierOnly ? "Нэгдсэн бараа" : "Буцах"}
                >
                  <ArrowLeft className="h-5 w-5" />
                </Link>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#00c2ff] text-[#003548]">
                  <UtensilsCrossed className="h-6 w-6" />
                </span>
                <div className="min-w-0 border-l border-[#273647] pl-3">
                  <p className="text-[10px] font-black uppercase tracking-[0.22em] text-[#92d9ff]">
                    Restaurant POS
                  </p>
                  <h2 className="truncate text-xl font-black leading-none tracking-tight text-[#d4e4fa]">
                    Ресторан касс
                  </h2>
                  <p className="mt-1 truncate text-xs font-semibold text-[#bcc8d1]">
                    {selectedRegister?.branch.name || "Салбар сонгоогүй"} ·{" "}
                    {shiftMatchesRegister ? "Ээлж нээлттэй" : "Ээлж хаалттай"} ·
                    Ширээ {selectedTable.label}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  className="flex min-h-10 items-center gap-3 rounded-lg border border-[#3d484f] bg-[#122131] px-3 py-2"
                  aria-busy={drawerLoading}
                >
                  <Banknote aria-hidden="true" className="h-5 w-5 shrink-0 text-emerald-300" />
                  <div>
                    <p className="text-[10px] font-bold text-[#bcc8d1]">Касс дахь бэлэн</p>
                    <p className={`text-sm font-black tabular-nums ${drawerError ? "text-amber-200" : "text-emerald-300"}`}>
                      {!shiftMatchesRegister
                        ? "Ээлж хаалттай"
                        : drawerError
                          ? "Дүн авахад алдаа гарлаа"
                          : drawerSummary && drawerSummary.shift.id === shift?.id
                            ? formatMoney(drawerSummary.expectedCash)
                            : "Ачаалж байна…"}
                    </p>
                    <p className="text-[10px] text-[#bcc8d1]">Нээлттэй ээлжийн тооцоолсон үлдэгдэл</p>
                  </div>
                  {shiftMatchesRegister && (
                    <button
                      type="button"
                      onClick={() => void refreshCashDrawerSummary()}
                      disabled={drawerLoading}
                      aria-label="Кассын бэлэн мөнгөний дүн шинэчлэх"
                      title={drawerError || "Бэлэн мөнгөний дүн шинэчлэх"}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#bcc8d1] hover:bg-[#273647] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-40"
                    >
                      <RefreshCw aria-hidden="true" className="h-4 w-4" />
                    </button>
                  )}
                </div>

              {features.restaurantPos && <button
                type="button"
                onClick={() => void handleOpenQrModal()}
                disabled={!selectedRegister || diningTables.length === 0}
                className="flex min-h-10 items-center gap-2 rounded-lg border border-[#3d484f] bg-[#122131] px-3 py-2 text-xs font-bold text-[#d4e4fa] hover:border-sky-300/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-40"
              ><QrCode aria-hidden="true" className="h-4 w-4" />Ширээний QR меню</button>}
              <RestaurantManagementMenu
                cashierOnly={cashierOnly}
                shiftOpen={shiftMatchesRegister}
                qrDisabled={!selectedRegister || diningTables.length === 0}
                onQr={() => void handleOpenQrModal()}
                onCustomerDisplay={openCustomerDisplay}
                onShiftHistory={() => { setShowShiftHistory(true); setShiftHistoryError(""); }}
                onSalesHistory={() => { setSalesHistoryOpen(true); setSalesHistoryError(""); }}
                registerControls={(closeMenu) => (
                  <div className="flex flex-col gap-3">
                <select
                  value={selectedRegisterId}
                  onChange={(event) => handleRegisterChange(event.target.value)}
                  disabled={
                    setupLoading ||
                    registers.length === 0 ||
                    Boolean(shift?.registerId)
                  }
                  className="h-10 w-full min-w-0 rounded-lg border border-[#3d484f] bg-[#122131] px-3 text-sm font-bold text-[#d4e4fa] outline-none disabled:cursor-not-allowed disabled:opacity-60"
                  aria-label="POS касс сонгох"
                >
                  {registers.length === 0 ? (
                    <option value="">POS касс байхгүй</option>
                  ) : null}
                  {registers.map((register) => (
                    <option key={register.id} value={register.id}>
                      {register.branch.name} · {register.label || register.name}
                    </option>
                  ))}
                </select>
                {shiftMatchesRegister ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSetupError("");
                      setDrawerError("");
                      closeMenu();
                      setShowCloseShift(true);
                    }}
                    className="h-10 shrink-0 rounded-lg border border-rose-300/50 px-4 text-sm font-black text-rose-200 transition hover:bg-rose-300 hover:text-white"
                  >
                    Ээлж хаах
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => { closeMenu(); setShowOpenShift(true); }}
                    disabled={!selectedRegister || setupLoading}
                    className="h-10 shrink-0 rounded-lg bg-[#00c2ff] px-4 text-sm font-black text-[#003548] transition hover:bg-[#75d1ff] disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                  >
                    Ээлж нээх
                  </button>
                )}
                  </div>
                )}
              />
              </div>
            </div>
          </header>



          <ProductImageNotice className="mt-3" />

          {setupLoading ? (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#273647] bg-[#122131] px-4 py-3 text-sm font-bold text-slate-300">
              <Loader2 className="h-4 w-4 animate-spin" />
              POS кассын тохиргоо ачаалж байна...
            </div>
          ) : null}

          {setupError ? (
            <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-rose-300/30 bg-rose-300/10 px-4 py-3 text-sm font-bold text-rose-200">
              <span>{setupError}</span>
              <button
                type="button"
                onClick={() => void loadPosSetup()}
                className="inline-flex shrink-0 items-center gap-1.5 text-xs font-black text-rose-200"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Дахин шалгах
              </button>
            </div>
          ) : null}

          {!setupLoading && registers.length === 0 ? (
            <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-amber-300/30 bg-amber-300/10 px-4 py-3 text-sm font-bold text-amber-200">
              <span>
                Энэ байгууллагад батлагдсан POS register алга. Admin хэсгээс
                салбар, POS register үүсгэж идэвхжүүлсний дараа касс ажиллана.
              </span>
              <button
                type="button"
                onClick={() => void loadPosSetup()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-[#122131] px-3 py-2 text-xs font-black text-amber-200 transition hover:bg-amber-300/15"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Дахин шалгах
              </button>
            </div>
          ) : null}



          <section className="mt-2 shrink-0 rounded-lg border border-[#273647] bg-[#122131] px-2 py-2 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-300/10 text-sky-600">
                  <LayoutGrid className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-xs font-black text-slate-100">Ширээ</p>
                  <p className="text-[10px] font-semibold text-slate-400">
                    {selectedTable.id ? `Сонгосон: ${selectedTable.label}` : "Шинэ ширээ нэмнэ үү"}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span className="text-[11px] font-bold text-slate-500">
                  {activeTables} идэвхтэй · {diningTables.length} ширээ
                </span>
                <button
                  type="button"
                  onClick={openTableManager}
                  disabled={!selectedRegister || ticketSaving || kitchenSubmitting || checkoutSubmitting || clearSubmitting || qpayPaymentActive}
                  className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-sky-300/40 bg-sky-300/10 px-3 text-xs font-black text-sky-200 transition hover:bg-sky-300/15 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Pencil aria-hidden="true" className="h-4 w-4" />
                  Засах
                </button>
              </div>
            </div>
            {tablesError ? (
              <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-xs font-bold text-rose-200">
                <span>{tablesError}</span>
                <button type="button" onClick={() => void loadTables()}>
                  Дахин ачаалах
                </button>
              </div>
            ) : null}
            <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-0.5">
              {tablesLoading ? (
                <div className="flex h-11 min-w-full items-center justify-center gap-2 text-xs font-bold text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Ширээ ачаалж байна...
                </div>
              ) : diningTables.length === 0 ? (
                <p className="py-3 text-xs font-semibold text-slate-400">
                  Ширээ байхгүй байна. «Засах» товчоор орж шинэ ширээ нэмнэ үү.
                </p>
              ) : (
                diningTables.map((table) => {
                  const isSelected = table.id === selectedTable.id;
                  const displayStatus =
                    isSelected && ticketLines.length > 0
                      ? table.status === "FREE"
                        ? "OPEN"
                        : table.status
                      : table.status;
                  const displayTotal =
                    isSelected && ticketLines.length > 0 && table.currentTickets.length <= 1
                      ? total
                      : table.total;
                  return (
                    <button
                      key={table.id}
                      type="button"
                      onClick={() => handleTableSelect(table)}
                      disabled={
                        ticketSaving ||
                        kitchenSubmitting ||
                        checkoutSubmitting ||
                        clearSubmitting ||
                        qpayPaymentActive
                      }
                      className={`h-11 w-[86px] shrink-0 rounded-lg border px-2 py-1.5 text-left transition ${
                        isSelected
                          ? "border-[#00c2ff] bg-[#00c2ff] text-[#003548] shadow-lg shadow-[#00c2ff]/20"
                          : `${tableStatusStyles[displayStatus]} hover:border-[#75d1ff]/60`
                      }`}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-base font-black leading-none">
                          {table.label}
                        </span>
                        <span className="inline-flex items-center gap-0.5 text-[9px] font-black opacity-80">
                          <Users className="h-2.5 w-2.5" />
                          {table.seats}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-[9px] font-black opacity-90">
                        {tableStatusCopy[displayStatus]}
                        {displayTotal > 0
                          ? ` · ${formatMoney(displayTotal)}`
                          : ""}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </section>

            <div className="mt-2 flex shrink-0 w-full items-center gap-2">
              <label className="relative min-w-56 flex-1">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#75d1ff]" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="h-9 w-full rounded-lg border border-[#3d484f] bg-[#051424] pl-11 pr-4 text-sm font-semibold text-[#d4e4fa] outline-none transition placeholder:text-[#86929a] focus:border-[#00c2ff]/70"
                  aria-label="Хоол, ундаа хайх"
                  placeholder="Хоол, ундаа хайх..."
                />
              </label>
            </div>
          <div className="mt-2 flex shrink-0 items-center justify-between gap-4">
            <div className="flex min-w-0 gap-7 overflow-x-auto pb-1">
              {categoryFilters.map((category) => (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => setActiveCategory(category.id)}
                  className={`relative h-9 shrink-0 text-sm font-bold transition ${
                    activeCategory === category.id
                      ? "text-sky-200"
                      : "text-slate-500 hover:text-slate-100"
                  }`}
                >
                  {category.label}
                  {activeCategory === category.id ? (
                    <span className="absolute inset-x-0 -bottom-1 h-0.5 rounded-full bg-[#00c2ff]" />
                  ) : null}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg border border-[#273647] bg-[#122131] px-4 text-sm font-bold text-slate-200 shadow-sm transition hover:bg-[#0d1c2d]"
            >
              <ChevronDown className="h-4 w-4" />
              Ширээ {selectedTable.label} · {orderModeCopy[orderMode]}
            </button>
          </div>

          <div className="mt-2 flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center justify-between gap-4">
              <h3 className="text-xl font-bold tracking-normal text-slate-100">
                Меню сонгох
              </h3>
              <div className="flex items-center gap-3">
                <p className="text-sm font-semibold text-slate-500">
                  {filteredMenu.length} item
                </p>
                <button
                  type="button"
                  onClick={() => void loadMenu()}
                  disabled={menuLoading}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#273647] bg-[#122131] px-3 text-sm font-black text-slate-300 transition hover:bg-[#0d1c2d] disabled:cursor-not-allowed disabled:opacity-50"
                  aria-label="Меню шинэчлэх"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${menuLoading ? "animate-spin" : ""}`}
                  />
                  Шинэчлэх
                </button>
                {!cashierOnly && <button
                  type="button"
                  onClick={openProductManager}
                  disabled={!selectedRegister}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-sky-300/40 bg-sky-300/10 px-3 text-sm font-black text-sky-200 transition hover:bg-sky-300/15 disabled:cursor-not-allowed disabled:border-[#273647] disabled:bg-[#0d1c2d] disabled:text-slate-400"
                >
                  <Plus className="h-4 w-4" />
                  Хоол нэмэх
                </button>}
              </div>
            </div>

            {menuLoading ? (
              <div className="flex min-h-0 flex-1 items-center justify-center">
                <Loader2 className="h-7 w-7 animate-spin text-slate-500" />
              </div>
            ) : menuError ? (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center text-center">
                <p className="text-sm font-bold text-rose-600">{menuError}</p>
                <button
                  type="button"
                  onClick={() => void loadMenu()}
                  className="mt-3 h-9 rounded-lg border border-[#273647] bg-[#122131] px-4 text-sm font-bold text-slate-200 hover:bg-[#0d1c2d]"
                >
                  Дахин ачаалах
                </button>
              </div>
            ) : filteredMenu.length === 0 ? (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[#3d484f] bg-[#122131]/60 text-center">
                <ChefHat className="h-9 w-9 text-slate-400" />
                <p className="mt-3 text-sm font-bold text-slate-300">
                  {query || activeCategory !== "all"
                    ? "Тохирох хоол олдсонгүй"
                    : "Менюд хоол бүртгэгдээгүй байна"}
                </p>
                {!cashierOnly && !query && activeCategory === "all" ? (
                  <button
                    type="button"
                    onClick={openProductManager}
                    className="mt-4 inline-flex h-9 items-center gap-2 rounded-lg bg-sky-400 px-4 text-sm font-black text-white"
                  >
                    <Plus className="h-4 w-4" />
                    Хоол нэмэх
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="mt-2 grid min-h-0 flex-1 auto-rows-[124px] grid-cols-[repeat(auto-fill,minmax(150px,1fr))] content-start gap-2 overflow-y-auto pr-1">
                {filteredMenu.map((item) => (
                  <RestaurantMenuCard
                    key={item.id}
                    name={item.name}
                    price={formatMoney(item.price)}
                    available={item.available}
                    visual={<DishVisual tone={item.tone} size="sm" imageUrl={item.imageUrl} />}
                    onSelect={() => void addItem(item)}
                    disabled={
                      item.available <= 0 ||
                      !selectedTable.id ||
                      !shiftMatchesRegister ||
                      selectedTicketPaid ||
                      ticketSaving ||
                      kitchenSubmitting ||
                      checkoutSubmitting ||
                      clearSubmitting ||
                      qpayPaymentActive
                    }
                  />
                ))}
              </div>
            )}
          </div>
        </main>

        <aside className={`${workspaceStyles.cart} flex flex-col overflow-hidden border-l border-[#273647] bg-[#122131] px-3 py-3`}>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold text-slate-500">
                    {selectedTicketPaid ? "Төлсөн захиалга" : "Идэвхтэй захиалга"}
                  </p>
                  <h3 className="truncate text-base font-bold leading-5 text-slate-100">
                    Ширээ {selectedTable.label}
                  </h3>
                  <p className="mt-0.5 text-[10px] font-medium text-slate-500">
                    {selectedTable.zone} · {selectedTable.seats} суудал
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-md px-2 py-1 text-[10px] font-bold ${
                    shiftMatchesRegister
                      ? "bg-[#00c2ff]/15 text-[#92d9ff]"
                      : "bg-amber-300/10 text-amber-200"
                  }`}
                >
                  {shiftMatchesRegister ? "Ээлж нээлттэй" : "Ээлж хаалттай"}
                </span>
              </div>
              {selectedTable.currentTickets.length > 1 ? (
                <label className="mt-3 block text-xs font-semibold text-slate-300">
                  Захиалга ({selectedTable.currentTickets.length})
                  <select
                    className="mt-1 w-full rounded-lg border border-slate-600 bg-[#122131] px-2 py-2 text-sm text-slate-100"
                    value={selectedTable.currentTicket?.id ?? ""}
                    disabled={ticketSaving || kitchenSubmitting || checkoutSubmitting || clearSubmitting || qpayPaymentActive || cardProcessing}
                    onChange={(event) => {
                      setSelectedTicketId(event.target.value);
                      setSelectedCreditBorrowerId("");
                      setCreditSearch("");
                      setPaymentDialogOpen(false);
                      setCheckoutError("");
                      setNotice("");
                      setCustomerDisplaySuccess(null);
                    }}
                  >
                    {selectedTable.currentTickets.map((ticket) => (
                      <option key={ticket.id} value={ticket.id}>
                        {ticket.ticketNo} · {formatMoney(ticket.total)} · {ticket.status === "PAID" ? "Төлсөн" : "Төлөөгүй"}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <RestaurantKitchenProgress tickets={selectedTable.currentTicket?.kitchenTickets ?? []} />
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                {(["DINE_IN", "TO_GO", "DELIVERY"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => void handleOrderModeChange(mode)}
                    disabled={
                      ticketSaving ||
                      kitchenSubmitting ||
                      selectedTicketPaid ||
                      qpayPaymentActive
                    }
                    className={`h-8 rounded-md border text-xs font-bold transition ${
                      orderMode === mode
                        ? "border-[#00c2ff] bg-[#00c2ff] text-[#003548]"
                        : "border-[#273647] bg-[#0d1c2d] text-[#bcc8d1] hover:bg-[#1c2b3c]"
                    }`}
                  >
                    {orderModeCopy[mode]}
                  </button>
                ))}
              </div>

              {orderMode === "DINE_IN" ? (
                <button
                  type="button"
                  onClick={() => void handleSendKitchen()}
                  disabled={!canSendKitchen}
                  title={
                    hasUnsentItems
                      ? "Шинэ хоолнуудыг гал тогоо руу илгээх"
                      : selectedTicketPaid
                        ? "Төлөгдсөн ticket-ийг гал тогоо руу илгээх боломжгүй"
                        : "Гал тогоо руу илгээх шинэ хоол байхгүй"
                  }
                  className="mt-2 flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-[#00c2ff]/40 bg-[#00c2ff]/10 text-xs font-bold text-[#92d9ff] transition hover:border-[#00c2ff] hover:bg-[#00c2ff] hover:text-[#003548] disabled:cursor-not-allowed disabled:border-[#273647] disabled:bg-[#122131]/5 disabled:text-slate-500"
                >
                  {kitchenSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ChefHat className="h-4 w-4" />
                  )}
                  {kitchenSubmitting
                    ? "Гал тогоо руу илгээж байна..."
                    : "Гал тогоо руу илгээх"}
                  <Send className="h-4 w-4" />
                </button>
              ) : (
                <div className="mt-2 rounded-md border border-sky-300/40/30 bg-sky-300/10 px-2 py-1.5 text-[10px] font-medium leading-4 text-sky-100">
                  Төлбөр амжилттай бүртгэгдсэний дараа захиалга гал тогоо руу
                  автоматаар илгээгдэнэ.
                </div>
              )}

              <div className="mt-2 flex items-center justify-between gap-2 border-b border-[#273647] pb-1.5 text-xs font-bold text-slate-200">
                <span>Сагсны бараа</span>
                <span className="shrink-0 rounded-full bg-[#122131]/5 px-2 py-0.5 text-[10px] font-black text-slate-500">
                  {ticketLines.length} мөр
                </span>
              </div>
            </div>

            <div className="min-h-24 space-y-1.5 py-2 pr-1">
              {ticketLines.length === 0 ? (
                <div className="flex h-full min-h-40 flex-col items-center justify-center text-center">
                  <UtensilsCrossed className="h-8 w-8 text-slate-200" />
                  <p className="mt-3 text-sm font-bold text-slate-500">
                    Менюгээс хоол сонгоно уу
                  </p>
                  {lastReceipt ? (
                    <div className="mt-5 w-full rounded-xl border border-emerald-300/20 bg-emerald-300/10 p-4 text-left">
                      <p className="text-[11px] font-black uppercase tracking-wider text-emerald-300">
                        Сүүлийн төлөгдсөн баримт
                      </p>
                      <div className="mt-2 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-black text-slate-100">
                            {lastReceipt.receiptNo}
                          </p>
                          <p className="mt-1 text-xs font-semibold text-emerald-100/80">
                            Төлөгдсөн ticket active захиалгаас гарсан.
                          </p>
                        </div>
                        <span className="shrink-0 text-sm font-black tabular-nums text-slate-100">
                          {formatMoney(lastReceipt.grandTotal)}
                        </span>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => printReceipt(lastReceipt)}
                          className="flex h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-300/30/30 text-xs font-black text-emerald-100 hover:bg-emerald-300 hover:text-white"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          Дахин хэвлэх
                        </button>
                        <button
                          type="button"
                          onClick={() => setReceiptPreviewOpen(true)}
                          className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-300 text-xs font-black text-white hover:bg-emerald-200"
                        >
                          <ReceiptText className="h-3.5 w-3.5" />
                          Баримт харах
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : (
                ticketLines.map((line, index) => (
                  <RestaurantCartItem
                    key={line.id}
                    line={{ ...line, price: saleLines[index].unitPrice - saleLines[index].discountAmount }}
                    employeePricing={Boolean(employeeDiscount?.employeePrices)}
                    originalPrice={line.price}
                    onDiscountChange={(discountPercent) => {
                      if (ticketSaving || selectedTicketPaid || qpayPaymentActive || checkoutSubmitting || cardProcessing) return;
                      void persistTicketLines(ticketLines.map((item) => item.id === line.id ? { ...item, discountPercent, applyDiscount: discountPercent > 0 } : item)).catch(() => null);
                    }}
                    ticketSaving={ticketSaving}
                    cancellationPending={Boolean(cancellingLineId)}
                    cancellingLine={cancellingLineId === line.id}
                    readOnly={selectedTicketPaid || qpayPaymentActive || checkoutSubmitting || cardProcessing}
                    formatPrice={formatMoney}
                    onQuantityChange={(delta) => void changeQty(line.id, delta)}
                    onNoteChange={(note) => updateNote(line.id, note)}
                    onSaveNote={() => void saveCurrentNotes()}
                    onRemove={() => void removeLine(line.id)}
                  />
                ))
              )}
            </div>

          </div>

          <div className={`${workspaceStyles.summary} min-h-0 shrink-0 overflow-y-auto overscroll-contain border-t border-[#273647] pt-2 pr-1`}>
            <TotalLine
              label="Сонгосон хөнгөлөлт"
              value={
                discount > 0 ? `-${formatMoney(discount)}` : formatMoney(0)
              }
            />
            <TotalLine label="Sub total" value={formatMoney(subtotal)} />
            <TotalLine label="Total" value={formatMoney(total)} strong />

            {ebarimtReady && paymentMethod !== "CREDIT" ? (
              <div className="mt-3 rounded-xl border border-[#273647] bg-[#122131] p-3 shadow-sm">
                <p className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                  Ebarimt авах төрөл
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      companyLookupRequestRef.current += 1;
                      setEbarimtBuyerMode("B2C");
                      setCompanyLookupLoading(false);
                      setCompanyLookupError("");
                      setCheckoutError("");
                    }}
                    disabled={checkoutSubmitting || qpayPaymentActive}
                    className={`flex h-10 items-center justify-center gap-2 rounded-lg border text-xs font-black transition disabled:opacity-50 ${
                      ebarimtBuyerMode === "B2C"
                        ? "border-emerald-300 bg-emerald-300 text-white"
                        : "border-[#273647] bg-[#0d1c2d] text-slate-300 hover:border-emerald-300 hover:bg-emerald-300/10"
                    }`}
                  >
                    <UserRound className="h-4 w-4" />
                    Хувь хүн
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEbarimtBuyerMode("B2B");
                      setCheckoutError("");
                    }}
                    disabled={checkoutSubmitting || qpayPaymentActive}
                    className={`flex h-10 items-center justify-center gap-2 rounded-lg border text-xs font-black transition disabled:opacity-50 ${
                      ebarimtBuyerMode === "B2B"
                        ? "border-emerald-300 bg-emerald-300 text-white"
                        : "border-[#273647] bg-[#0d1c2d] text-slate-300 hover:border-emerald-300 hover:bg-emerald-300/10"
                    }`}
                  >
                    <Building2 className="h-4 w-4" />
                    Байгууллага
                  </button>
                </div>

                {ebarimtBuyerMode === "B2B" ? (
                  <div className="mt-2">
                    <div className="flex gap-2">
                      <input
                        inputMode="numeric"
                        maxLength={7}
                        value={companyRegNo}
                        onChange={(event) => {
                          const value = event.target.value
                            .replace(/\D/g, "")
                            .slice(0, 7);
                          companyLookupRequestRef.current += 1;
                          setCompanyRegNo(value);
                          setCompanyLookup(null);
                          setCompanyLookupLoading(false);
                          setCompanyLookupError("");
                          setCheckoutError("");
                        }}
                        disabled={checkoutSubmitting || qpayPaymentActive}
                        placeholder="Регистрийн 7 орон"
                        className="h-10 min-w-0 flex-1 rounded-lg border border-[#273647] bg-[#0d1c2d] px-3 text-xs font-bold text-slate-100 outline-none placeholder:text-slate-500 focus:border-emerald-400 focus:bg-[#122131] disabled:opacity-50"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          void lookupCompanyBuyer().catch(() => null)
                        }
                        disabled={
                          companyLookupLoading ||
                          companyRegNo.length !== 7 ||
                          checkoutSubmitting ||
                          qpayPaymentActive
                        }
                        className="flex h-10 min-w-16 items-center justify-center rounded-lg bg-slate-900 px-3 text-xs font-black text-slate-100 disabled:opacity-40"
                      >
                        {companyLookupLoading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          "Шалгах"
                        )}
                      </button>
                    </div>
                    {companyLookup ? (
                      <div className="mt-2 flex items-start gap-2 rounded-lg bg-emerald-300/10 px-3 py-2 text-[11px] font-bold leading-4 text-emerald-200">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          {companyLookup.name || "Байгууллага"} · TIN{" "}
                          {companyLookup.tin}
                        </span>
                      </div>
                    ) : null}
                    {companyLookupError ? (
                      <p className="mt-2 text-[11px] font-bold leading-4 text-rose-600">
                        {companyLookupError}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="mt-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-500">
                  Төлбөрийн хэлбэр
                </p>
                <button
                  type="button"
                  onClick={openCreditList}
                  disabled={!user.organizationId}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-300/10 px-2.5 text-[11px] font-black text-amber-200 transition hover:bg-amber-300/15 disabled:cursor-not-allowed disabled:border-[#273647] disabled:bg-[#0d1c2d] disabled:text-slate-500"
                >
                  <HandCoins className="h-3.5 w-3.5" />
                  Зээлийн жагсаалт
                </button>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {paymentOptions.map((option) => {
                  const Icon = option.icon;
                  const isActive = paymentMethod === option.value;

                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => {
                        if (
                          option.enabled &&
                          !selectedTicketPaid &&
                          !qpayPaymentActive &&
                          !cardProcessing
                        ) {
                          registeredCreditLookup.invalidate();
                          setPaymentMethod(option.value);
                          setPaymentDialogOpen(true);
                          setCheckoutError("");
                          if (option.value === "CREDIT") {
                            void loadCreditBorrowers();
                          }
                        }
                      }}
                      disabled={
                        !option.enabled ||
                        selectedTicketPaid ||
                        qpayPaymentActive ||
                        cardProcessing
                      }
                      title={
                        option.enabled
                          ? option.label
                          : `${option.label} төлбөр дараагийн үе шатанд холбогдоно`
                      }
                      aria-pressed={isActive}
                      className={`flex h-12 flex-col items-center justify-center gap-1 rounded-lg border text-xs font-bold transition ${
                        isActive
                          ? "border-[#92d9ff] bg-[#92d9ff] text-[#003548] shadow-lg shadow-[#00c2ff]/20"
                          : option.enabled
                            ? "border-[#273647] bg-[#122131] text-slate-300 hover:border-sky-300/40 hover:bg-sky-300/10"
                            : "cursor-not-allowed border-[#273647] bg-[#122131] text-slate-500"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

          </div>
          {selectedTicketPaid ? (
            <button type="button" onClick={() => setPaymentDialogOpen(true)} aria-haspopup="dialog" className="mt-2 min-h-9 w-full shrink-0 rounded-lg border border-emerald-300 bg-emerald-300/10 px-3 py-2 text-xs font-bold text-emerald-200 transition-colors hover:bg-emerald-300/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500">
              Төлсөн захиалга · Ширээ чөлөөлөх
            </button>
          ) : null}
        </aside>
      </div>

      {qrFiscalReceipts.pending > 0 ? (
        <aside role="status" className="fixed bottom-4 left-4 z-30 max-w-sm rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 shadow-sm">
          <p className="font-semibold">QR менюгийн eBarimt · {qrFiscalReceipts.pending} хүлээгдэж байна</p>
          {qrFiscalReceipts.issue ? <p className="mt-1">{qrFiscalReceipts.issue}</p> : null}
        </aside>
      ) : null}
      {notice ? <RestaurantNotice message={notice} onDismiss={dismissNotice} /> : null}
      {borrowerDialogOpen && user.organizationId ? (
        <RestaurantBorrowerDialog organizationId={user.organizationId} onClose={() => setBorrowerDialogOpen(false)} onCreated={handleBorrowerCreated} />
      ) : null}
      {paymentDialogOpen ? (
        <RestaurantPaymentDialog title={selectedTicketPaid ? "Төлсөн захиалга" : `${selectedPayment.label} төлбөр`} tableLabel={selectedTable.label} amount={formatMoney(total)} busy={checkoutSubmitting || cardProcessing || cardSetupSubmitting || clearSubmitting || releasingTerminal} onClose={() => setPaymentDialogOpen(false)}>
          {!selectedTicketPaid ? (
            <RestaurantEmployeeDiscount
              employeePricingEnabled={employeePricingEnabled}
              customer={employeeNeedsCheck ? null : employeeDiscount}
              phone={employeePhone}
              loading={employeeDiscountLoading}
              disabled={checkoutSubmitting || cardProcessing || qpayPaymentActive}
              error={employeeNeedsCheck ? "Сагс өөрчлөгдсөн байна. Ажилтны үнийг дахин шалгана уу." : employeeDiscountError}
              onPhoneChange={(phone) => {
                setEmployeePhone(phone);
                setEmployeeDiscount(null);
                setEmployeeDiscountError("");
                setCheckoutError("");
              }}
              onCheck={() => void resolveEmployeeDiscount(employeePhone, true).catch(() => null)}
              onRemove={() => {
                setEmployeeDiscount(null);
                setEmployeePhone("");
                setEmployeeDiscountError("");
                setCheckoutError("");
              }}
            />
          ) : null}
            {paymentMethod === "CARD" && !cardTerminalReady && !showCardTerminalSetup ? (
              <div className="mt-3 flex items-center justify-between gap-3 text-[11px] text-slate-400">
                <p>Тусдаа терминалаар авсан картын төлбөрийг бүртгэнэ.</p>
                <button type="button" onClick={() => { setShowCardTerminalSetup(true); setCardSetupError(""); }} className="shrink-0 rounded-lg px-2 py-2 font-semibold text-slate-400 underline underline-offset-2 hover:text-sky-200">Тохиргоо</button>
              </div>
            ) : null}
            {paymentMethod === "CARD" && (cardTerminalReady || showCardTerminalSetup) ? (
              <div className="mt-3 rounded-xl border border-sky-300/25 bg-sky-300/10 p-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-black text-sky-200">
                      Картын terminal
                    </p>
                    <p className="mt-1 text-[11px] font-semibold leading-4 text-sky-200">
                      {cardTerminalReady
                        ? cardPaymentModeLabel
                        : `${cardPaymentModeLabel} Terminal холбовол төлбөр terminal руу илгээгдэнэ.`}
                    </p>
                  </div>
                  {cardTerminalReady ? (
                    <span className="shrink-0 rounded-full bg-emerald-300 px-2 py-1 text-[10px] font-black text-slate-950">
                      READY
                    </span>
                  ) : (
                    <span className="shrink-0 rounded-full bg-amber-300 px-2 py-1 text-[10px] font-black text-slate-950">
                      MANUAL
                    </span>
                  )}
                </div>

                {cardMessage && !cardTerminalBlock ? (
                  <p className="mt-2 rounded-lg border border-sky-300/25 bg-[#122131] px-3 py-2 text-xs font-bold leading-5 text-sky-200">
                    {cardMessage}
                  </p>
                ) : null}

                {!cardTerminalReady ? (
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => {
                        setShowCardTerminalSetup((current) => !current);
                        setCardSetupError("");
                      }}
                      className="inline-flex h-8 items-center justify-center gap-2 rounded-lg border border-sky-300 bg-[#122131] px-3 text-[11px] font-black text-sky-200 transition hover:bg-sky-100"
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      {showCardTerminalSetup
                        ? "Terminal тохиргоо хаах"
                        : "Terminal тохируулах"}
                    </button>

                    {showCardTerminalSetup ? (
                      <div className="mt-3 space-y-3">
                        <div className="grid grid-cols-2 gap-2">
                          {(["ANDROID_PGW", "MINU_AGENT"] as const).map(
                            (provider) => (
                              <button
                                key={provider}
                                type="button"
                                onClick={() => {
                                  setCardSetupProvider(provider);
                                  setCardSetupError("");
                                }}
                                className={`h-9 rounded-lg border text-xs font-black transition ${
                                  cardSetupProvider === provider
                                    ? "border-sky-300 bg-sky-300 text-slate-950"
                                    : "border-white/10 bg-[#122131] text-slate-600 hover:border-sky-300 hover:text-sky-200"
                                }`}
                              >
                                {provider === "ANDROID_PGW"
                                  ? "Android PGW"
                                  : "Minu Agent"}
                              </button>
                            ),
                          )}
                        </div>

                        {cardSetupProvider === "ANDROID_PGW" ? (
                          <label className="block">
                            <span className="text-[10px] font-black uppercase tracking-wider text-sky-200">
                              Bridge URL
                            </span>
                            <input
                              value={cardSetupBridgeUrl}
                              onChange={(event) =>
                                setCardSetupBridgeUrl(event.target.value)
                              }
                              placeholder={DEFAULT_ANDROID_PGW_BRIDGE_URL}
                              className="mt-1 h-9 w-full rounded-lg border border-white/10 bg-[#122131] px-3 text-xs font-bold text-slate-100 outline-none placeholder:text-slate-500 focus:border-sky-400"
                            />
                          </label>
                        ) : (
                          <div className="space-y-2">
                            <input
                              value={cardSetupTerminalId}
                              onChange={(event) =>
                                setCardSetupTerminalId(event.target.value)
                              }
                              placeholder="Minu terminalId"
                              className="h-9 w-full rounded-lg border border-white/10 bg-[#122131] px-3 text-xs font-bold text-slate-100 outline-none placeholder:text-slate-500 focus:border-sky-400"
                            />
                            <div className="grid grid-cols-2 gap-2">
                              <input
                                value={cardSetupMinuUsername}
                                onChange={(event) =>
                                  setCardSetupMinuUsername(event.target.value)
                                }
                                placeholder={
                                  selectedRegister?.minuAgentUsername ||
                                  "Minu username"
                                }
                                className="h-9 rounded-lg border border-white/10 bg-[#122131] px-3 text-xs font-bold text-slate-100 outline-none placeholder:text-slate-500 focus:border-sky-400"
                              />
                              <input
                                value={cardSetupMinuBranchId}
                                onChange={(event) =>
                                  setCardSetupMinuBranchId(event.target.value)
                                }
                                placeholder={
                                  selectedRegister?.minuAgentBranchId ||
                                  "Minu branchId"
                                }
                                className="h-9 rounded-lg border border-white/10 bg-[#122131] px-3 text-xs font-bold text-slate-100 outline-none placeholder:text-slate-500 focus:border-sky-400"
                              />
                            </div>
                            <input
                              value={cardSetupMinuPassword}
                              onChange={(event) =>
                                setCardSetupMinuPassword(event.target.value)
                              }
                              type="password"
                              placeholder={
                                selectedRegister?.minuAgentPasswordSet
                                  ? "Password хадгалагдсан бол хоосон үлдээж болно"
                                  : "Minu password"
                              }
                              className="h-9 w-full rounded-lg border border-white/10 bg-[#122131] px-3 text-xs font-bold text-slate-100 outline-none placeholder:text-slate-500 focus:border-sky-400"
                            />
                          </div>
                        )}

                        {cardSetupError ? (
                          <p className="rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-xs font-bold text-rose-100">
                            {cardSetupError}
                          </p>
                        ) : null}

                        <button
                          type="button"
                          onClick={() => void handleConnectCardTerminal()}
                          disabled={cardSetupSubmitting || !selectedRegister}
                          className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-sky-300 text-xs font-black text-slate-950 transition hover:bg-sky-200 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-500"
                        >
                          {cardSetupSubmitting ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CreditCard className="h-4 w-4" />
                          )}
                          Terminal холбох
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {paymentMethod === "CREDIT" ? (
              <div className="mt-3 rounded-xl border border-amber-300/25 bg-amber-300/5 p-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-black text-amber-200">
                      Бүртгэлтэй зээлдэгч
                    </p>
                    <p className="mt-1 text-[11px] font-semibold leading-4 text-amber-200">
                      Зээлдэгчээ сонгоод MGL бүртгэлийг утсаар шалгана.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadCreditBorrowers()}
                    disabled={creditBorrowersLoading}
                    className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-[#122131] px-2 text-[11px] font-black text-amber-200 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        creditBorrowersLoading ? "animate-spin" : ""
                      }`}
                    />
                    Шинэчлэх
                  </button>
                </div>

                <button type="button" onClick={() => setBorrowerDialogOpen(true)} disabled={checkoutSubmitting} aria-haspopup="dialog" className="mt-3 flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-amber-300 text-xs font-bold text-amber-200 transition hover:bg-amber-100 disabled:opacity-50">
                  <Plus aria-hidden="true" className="h-4 w-4" />Зээлдэгч бүртгэх
                </button>
                <label className="mt-3 flex h-10 items-center gap-2 rounded-lg border border-white/10 bg-[#122131] px-3">
                  <Search className="h-3.5 w-3.5 text-slate-500" />
                  <input
                    value={creditSearch}
                    onChange={(event) => setCreditSearch(event.target.value)}
                    placeholder="Нэр, утас, ажилтан хайх..."
                    className="h-full min-w-0 flex-1 bg-transparent text-xs font-semibold text-slate-100 outline-none placeholder:text-slate-500"
                  />
                </label>

                {creditBorrowersError ? (
                  <p className="mt-2 rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-xs font-bold text-rose-200">
                    {creditBorrowersError}
                  </p>
                ) : null}

                <div className="mt-3 max-h-28 space-y-2 overflow-y-auto pr-1">
                  {creditBorrowersLoading ? (
                    <div className="flex h-20 items-center justify-center gap-2 text-xs font-bold text-slate-500">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Зээлдэгчид ачаалж байна...
                    </div>
                  ) : filteredCreditBorrowers.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-300 bg-[#122131]/60 px-3 py-3 text-xs font-bold leading-5 text-slate-500">
                      Бүртгэлтэй зээлдэгч олдсонгүй.
                    </p>
                  ) : (
                    filteredCreditBorrowers.map((borrower) => {
                      const isSelected =
                        borrower.id === selectedCreditBorrowerId;
                      return (
                        <button
                          key={borrower.id}
                          type="button"
                          disabled={checkoutSubmitting}
                          onClick={() => {
                            registeredCreditLookup.invalidate();
                            setSelectedCreditBorrowerId(borrower.id);
                            void registeredCreditLookup.lookup(borrower.borrowerPhone || "");
                            setCheckoutError("");
                          }}
                          className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                            isSelected
                              ? "border-amber-300 bg-amber-300 text-slate-950"
                              : "border-white/10 bg-[#122131] text-slate-700 hover:border-amber-300"
                          }`}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-black">
                              {borrower.borrowerName}
                            </span>
                            <span className="shrink-0 rounded-full bg-black/10 px-2 py-0.5 text-[10px] font-black">
                              {borrower.targetType === "COMPANY"
                                ? "Байгууллага"
                                : "Хувь хүн"}
                            </span>
                          </span>
                          <span
                            className={`mt-1 block truncate text-[11px] font-semibold ${
                              isSelected ? "text-slate-100" : "text-slate-500"
                            }`}
                          >
                            {creditBorrowerSubtitle(borrower)}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                {selectedCreditBorrower && <div className="mt-3">
                  <RegisteredCreditUserLookup phone={selectedCreditBorrower.borrowerPhone || ""} state={registeredCreditLookup.state}
                    user={registeredCreditUser} disabled={checkoutSubmitting}
                    onLookup={() => void registeredCreditLookup.lookup(selectedCreditBorrower.borrowerPhone || "")} onSelect={registeredCreditLookup.select} />
                </div>}

                <div className="mt-3 grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                  <label className="block">
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-200">
                      Хугацаа
                    </span>
                    <input
                      value={creditTermMonths}
                      onChange={(event) =>
                        setCreditTermMonths(event.target.value)
                      }
                      inputMode="numeric"
                      className="mt-1 h-9 w-full rounded-lg border border-white/10 bg-[#122131] px-3 text-xs font-bold text-slate-100 outline-none focus:border-amber-400"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-200">
                      Тэмдэглэл
                    </span>
                    <input
                      value={creditNote}
                      onChange={(event) => setCreditNote(event.target.value)}
                      placeholder="Заавал биш"
                      className="mt-1 h-9 w-full rounded-lg border border-white/10 bg-[#122131] px-3 text-xs font-semibold text-slate-100 outline-none placeholder:text-slate-500 focus:border-amber-400"
                    />
                  </label>
                </div>

                <p className="mt-2 text-[11px] font-bold leading-4 text-amber-200">
                  Төлөх дүн {formatMoney(total)} · {safeCreditTermMonths} сар ·
                  дуусах өдөр {creditDueDateLabel}
                </p>
              </div>
            ) : null}

            {checkoutError ? (
              <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
                {checkoutError}
              </p>
            ) : null}

            {selectedTicketPaid ? (
              <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <p className="text-xs font-bold leading-5 text-emerald-800">
                  {orderMode === "DINE_IN"
                    ? "Төлбөр авсан ч үйлчлүүлэгч ширээн дээр сууж байгаа гэж үзнэ. Гарсны дараа ширээг чөлөөлнө."
                    : "Төлбөр бүртгэгдэж, захиалга гал тогоо руу илгээгдсэн. Захиалгыг хүлээлгэн өгсний дараа энэ байрыг чөлөөлнө."}
                </p>
                <button
                  type="button"
                  onClick={() => void handleClearTable()}
                  disabled={clearSubmitting}
                  className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-emerald-300 text-sm font-black text-slate-950 transition hover:bg-emerald-200 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {clearSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  Ширээ чөлөөлөх
                </button>
              </div>
            ) : (
              <div className="mt-5 border-t border-white/10 pt-4">
                {orderMode === "DINE_IN" && hasUnsentItems ? (
                  <p className="mb-3 flex items-start gap-2 text-xs leading-5 text-slate-400">
                    <ChefHat aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
                    Төлбөр баталгаажмагц шинэ хоолнууд гал тогоо руу илгээгдэнэ.
                  </p>
                ) : null}
                {checkoutMethod === "CARD" && cardTerminalBlock ? (
                  terminalReleaseAttemptId === cardTerminalBlock.attemptId ? (
                    <form onSubmit={releasePreviousCardPayment} className="space-y-3 rounded-xl border border-amber-300/40 bg-amber-300/10 p-3">
                      <p className="text-xs text-amber-100">
                        Терминал дээр {formatMoney(cardTerminalBlock.amount)}-ийн хүсэлт хаагдсан, мөнгө суутгагдаагүйг шалгана уу.
                      </p>
                      <label className="block text-xs font-bold text-amber-100">
                        Кассын нэвтрэх нууц үг
                        <input name="cashierPassword" type="password" autoComplete="off" maxLength={256}
                          required disabled={releasingTerminal}
                          className="mt-1 block w-full rounded-lg border border-white/20 bg-[#122131] px-3 py-2 text-white" />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <button type="submit" disabled={releasingTerminal || checkoutSubmitting || cardProcessing}
                          className="rounded-lg bg-amber-300 px-3 py-2 text-xs font-bold text-slate-950 disabled:opacity-60">
                          {releasingTerminal ? "Шалгаж байна…" : "Шалгасан · Кассыг чөлөөлөх"}
                        </button>
                        <button type="button" disabled={releasingTerminal} className="px-3 py-2 text-xs text-slate-200"
                          onClick={() => { setTerminalReleaseAttemptId(null); setCheckoutError(""); }}>
                          Буцах
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button type="button" disabled={checkoutSubmitting || cardProcessing || releasingTerminal}
                      onClick={() => { setTerminalReleaseAttemptId(cardTerminalBlock.attemptId); setCheckoutError(""); }}
                      className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-300 px-4 text-sm font-bold text-slate-950 hover:bg-amber-200 disabled:opacity-60">
                      <CreditCard aria-hidden="true" className="h-4 w-4" />
                      Өмнөх гүйлгээг цуцлах
                    </button>
                  )
                ) : (
                  <button type="button" onClick={() => void handleCheckout()} disabled={!canCheckout} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-sky-300 px-4 text-sm font-bold text-slate-950 transition hover:bg-sky-200 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-100">
                    {checkoutSubmitting ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <SelectedPaymentIcon aria-hidden="true" className="h-4 w-4" />}
                    {checkoutSubmitting ? "Төлбөр бүртгэж байна..." : zeroCostEmployeeSale ? "Төлбөргүй захиалгыг бүртгэх" : paymentMethod === "CARD" && !cardTerminalReady ? "Картын төлбөр бүртгэх" : selectedPayment.action}
                  </button>
                )}
                {selectedTicketActive ? (
                  <details className="mt-4 rounded-lg border border-white/10 px-3 py-2">
                    <summary className="cursor-pointer text-xs font-semibold text-slate-400 transition hover:text-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300">Захиалга цуцлах</summary>
                    <p className="mt-3 text-xs leading-5 text-slate-400">Захиалга болон гал тогоонд илгээсэн хоолнууд цуцлагдаж, ширээ сулрана.</p>
                    <button type="button" onClick={() => void handleClearTable({ forceCancel: true })} disabled={clearSubmitting || ticketSaving || kitchenSubmitting || checkoutSubmitting || qpayPaymentActive} className="mt-3 flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-rose-300/30 px-3 text-xs font-semibold text-rose-200 transition hover:bg-rose-300/10 disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-300">
                      {clearSubmitting ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Trash2 aria-hidden="true" className="h-4 w-4" />}
                      Захиалга цуцалж ширээ суллах
                    </button>
                  </details>
                ) : null}
              </div>
            )}
                  </RestaurantPaymentDialog>
      ) : null}

      {creditListOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#242735] shadow-2xl">
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-white/10 p-5">
              <div className="min-w-0">
                <p className="text-xs font-black uppercase tracking-wider text-amber-300">
                  Credit sales
                </p>
                <h3 className="mt-1 text-2xl font-black text-white">
                  Зээлийн жагсаалт
                </h3>
                <p className="mt-2 text-sm font-semibold text-slate-400">
                  {selectedRegister?.branch.name || "Салбар сонгогдоогүй"} дээрх
                  төлөгдөөгүй зээлүүд.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreditListOpen(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:text-white"
                aria-label="Хаах"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="shrink-0 border-b border-white/10 p-4">
              <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto]">
                <label className="flex h-11 min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-[#11131d] px-4">
                  <Search className="h-4 w-4 text-slate-500" />
                  <input
                    value={creditSalesSearch}
                    onChange={(event) =>
                      setCreditSalesSearch(event.target.value)
                    }
                    placeholder="Зээлдэгч, утас, баримт, хоолоор хайх..."
                    className="h-full min-w-0 flex-1 bg-transparent text-sm font-semibold text-slate-100 outline-none placeholder:text-slate-600"
                  />
                </label>
                <div className="flex h-11 items-center justify-center rounded-xl border border-amber-300/25 bg-amber-300/10 px-4 text-sm font-black text-amber-100">
                  {filteredCreditSaleGroups.length} хүн ·{" "}
                  {filteredCreditSales.length} зээл ·{" "}
                  {formatMoney(filteredCreditSalesTotalDue)}
                </div>
                <button
                  type="button"
                  onClick={() => void loadCreditSales()}
                  disabled={creditSalesLoading}
                  className="flex h-11 items-center justify-center gap-2 rounded-xl border border-white/10 px-4 text-sm font-black text-slate-100 transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${creditSalesLoading ? "animate-spin" : ""}`}
                  />
                  Шинэчлэх
                </button>
              </div>
              {creditSales.length > 0 ? (
                <p className="mt-2 text-xs font-bold text-slate-500">
                  Нийт нээлттэй үлдэгдэл: {formatMoney(totalOpenCreditDue)}
                </p>
              ) : null}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {creditRepaymentMessage &&
              !creditSalesLoading &&
              !creditSalesError ? (
                <div className="mb-3 rounded-xl border border-emerald-300/30 bg-emerald-300/10 px-4 py-3 text-sm font-bold text-emerald-100">
                  {creditRepaymentMessage}
                </div>
              ) : null}
              {creditSalesLoading ? (
                <div className="flex h-56 items-center justify-center gap-2 text-sm font-bold text-slate-500">
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Зээлийн жагсаалт ачаалж байна...
                </div>
              ) : creditSalesError ? (
                <div className="rounded-xl border border-rose-300/30 bg-rose-300/10 px-4 py-3 text-sm font-bold text-rose-200">
                  {creditSalesError}
                </div>
              ) : filteredCreditSaleGroups.length === 0 ? (
                <div className="flex h-56 flex-col items-center justify-center rounded-xl border border-dashed border-white/10 text-center">
                  <HandCoins className="h-9 w-9 text-slate-600" />
                  <p className="mt-3 text-sm font-black text-slate-300">
                    Зээл олдсонгүй
                  </p>
                  <p className="mt-1 text-xs font-semibold text-slate-500">
                    Шинэ зээл үүсэхэд энд автоматаар харагдана.
                  </p>
                </div>
              ) : (
                <div className="grid gap-3">
                  {filteredCreditSaleGroups.map((group) => (
                    <article
                      key={group.key}
                      className="rounded-2xl border border-white/10 bg-white/[0.03] p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-base font-black text-white">
                              {group.borrowerName}
                            </p>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black ${
                                group.overdue
                                  ? "bg-rose-300/15 text-rose-200"
                                  : "bg-emerald-300/15 text-emerald-200"
                              }`}
                            >
                              {group.overdue ? "Хугацаа хэтэрсэн" : "Нээлттэй"}
                            </span>
                            <span className="shrink-0 rounded-full bg-sky-300/10 px-2 py-0.5 text-[10px] font-black text-sky-100">
                              {group.credits.length} зээл · {group.totalLines}{" "}
                              мөр
                            </span>
                          </div>
                          <p className="mt-1 truncate text-xs font-semibold text-slate-500">
                            {[
                              group.borrowerPhone,
                              group.employeeName,
                              group.borrowerId,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-base font-black tabular-nums text-amber-200">
                            {formatMoney(group.totalDue)}
                          </p>
                          <p className="mt-1 text-[10px] font-bold text-slate-500">
                            нийт төлөх
                          </p>
                        </div>
                      </div>

                      {group.credits.length > 1 ? (
                        <div className="mt-3 grid gap-2 rounded-xl border border-amber-300/20 bg-amber-300/10 p-3 md:grid-cols-[minmax(0,1fr)_auto_auto_auto] md:items-center">
                          <p className="text-xs font-bold text-amber-100">
                            Энэ зээлдэгчийн {group.credits.length} зээлийг
                            нийтээр нь төлөх
                          </p>
                          <button
                            type="button"
                            onClick={() => void handlePayCreditGroupCash(group)}
                            disabled={
                              creditRepaymentId !== "" ||
                              Boolean(creditQPayRepayment) ||
                              cardProcessing ||
                              !shift ||
                              !shiftMatchesRegister
                            }
                            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-300 px-3 text-xs font-black text-slate-950 transition hover:bg-emerald-200 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                          >
                            <Banknote className="h-4 w-4" />
                            Нийт бэлэн
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePayCreditGroupCard(group)}
                            disabled={
                              creditRepaymentId !== "" ||
                              Boolean(creditQPayRepayment) ||
                              qpayPaymentActive ||
                              cardProcessing ||
                              !selectedRegister ||
                              !user.organizationId
                            }
                            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-violet-300/40 bg-violet-300/10 px-3 text-xs font-black text-violet-100 transition hover:bg-violet-300 hover:text-slate-950 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-slate-700 disabled:text-slate-400"
                          >
                            <CreditCard className="h-4 w-4" />
                            Нийт карт
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleStartCreditGroupQPay(group)
                            }
                            disabled={
                              creditRepaymentId !== "" ||
                              Boolean(creditQPayRepayment) ||
                              qpayPaymentActive ||
                              cardProcessing ||
                              !selectedRegister ||
                              !user.organizationId
                            }
                            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-sky-300/40 bg-sky-300/10 px-3 text-xs font-black text-sky-100 transition hover:bg-sky-300 hover:text-slate-950 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-slate-700 disabled:text-slate-400"
                          >
                            <QrCode className="h-4 w-4" />
                            Нийт Minu
                          </button>
                        </div>
                      ) : null}

                      <div className="mt-3 space-y-3">
                        {group.credits.map((credit) => {
                          const visibleLines = credit.lines.slice(0, 3);
                          const hiddenLineCount = Math.max(
                            0,
                            credit.lines.length - visibleLines.length,
                          );
                          const payingThisCredit =
                            creditRepaymentId === credit.id;
                          return (
                            <div
                              key={credit.id}
                              className="rounded-xl bg-[#11131d] p-3"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="truncate text-xs font-black text-slate-200">
                                    {credit.receiptNo}
                                  </p>
                                  <p className="mt-1 text-[11px] font-bold text-slate-500">
                                    Үүссэн:{" "}
                                    {formatReceiptDate(credit.createdAt)} ·
                                    Дуусах:{" "}
                                    {credit.dueDate
                                      ? formatReceiptDate(credit.dueDate)
                                      : "-"}
                                  </p>
                                </div>
                                <div className="shrink-0 text-right">
                                  <p className="text-sm font-black tabular-nums text-white">
                                    {formatMoney(credit.totalDue)}
                                  </p>
                                  <p className="mt-1 text-[10px] font-bold text-slate-500">
                                    {credit.termMonths} сар
                                  </p>
                                </div>
                              </div>

                              <div className="mt-3 space-y-2">
                                {visibleLines.length > 0 ? (
                                  visibleLines.map((line) => (
                                    <div
                                      key={line.id}
                                      className="flex items-center justify-between gap-3 text-xs"
                                    >
                                      <span className="min-w-0 truncate font-bold text-slate-200">
                                        {line.productName}
                                      </span>
                                      <span className="shrink-0 font-black tabular-nums text-white">
                                        {line.qty}ш ·{" "}
                                        {formatMoney(line.lineTotal)}
                                      </span>
                                    </div>
                                  ))
                                ) : (
                                  <p className="text-xs font-bold text-slate-500">
                                    Барааны мөр байхгүй.
                                  </p>
                                )}
                                {hiddenLineCount > 0 ? (
                                  <p className="text-[11px] font-bold text-slate-500">
                                    +{hiddenLineCount} мөр нэмэлт байна
                                  </p>
                                ) : null}
                              </div>

                              <div className="mt-3 grid grid-cols-3 gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handlePayCreditCash(credit)
                                  }
                                  disabled={
                                    payingThisCredit ||
                                    creditRepaymentId !== "" ||
                                    Boolean(creditQPayRepayment) ||
                                    cardProcessing ||
                                    !shift ||
                                    !shiftMatchesRegister
                                  }
                                  className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-emerald-300 text-xs font-black text-slate-950 transition hover:bg-emerald-200 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                                  title={
                                    shift && shiftMatchesRegister
                                      ? "Зээлийн төлөлтийг бэлнээр бүртгэх"
                                      : "Эхлээд рестораны кассын ээлж нээнэ үү"
                                  }
                                >
                                  {payingThisCredit ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Banknote className="h-4 w-4" />
                                  )}
                                  Бэлэн
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handlePayCreditCard(credit)
                                  }
                                  disabled={
                                    payingThisCredit ||
                                    creditRepaymentId !== "" ||
                                    Boolean(creditQPayRepayment) ||
                                    qpayPaymentActive ||
                                    cardProcessing ||
                                    !selectedRegister ||
                                    !user.organizationId
                                  }
                                  className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-violet-300/40 bg-violet-300/10 text-xs font-black text-violet-100 transition hover:bg-violet-300 hover:text-slate-950 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-slate-700 disabled:text-slate-400"
                                  title={
                                    cardTerminalReady
                                      ? "Зээлийн төлөлтийг картаар авах"
                                      : "Terminalгүй manual картаар төлөлт бүртгэх"
                                  }
                                >
                                  {payingThisCredit ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <CreditCard className="h-4 w-4" />
                                  )}
                                  Карт
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleStartCreditQPay(credit)
                                  }
                                  disabled={
                                    payingThisCredit ||
                                    creditRepaymentId !== "" ||
                                    Boolean(creditQPayRepayment) ||
                                    qpayPaymentActive ||
                                    cardProcessing ||
                                    !selectedRegister ||
                                    !user.organizationId
                                  }
                                  className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-sky-300/40 bg-sky-300/10 text-xs font-black text-sky-100 transition hover:bg-sky-300 hover:text-slate-950 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-slate-700 disabled:text-slate-400"
                                  title="Зээлийн төлөлтийг Minu-р авах"
                                >
                                  {payingThisCredit ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <QrCode className="h-4 w-4" />
                                  )}
                                  Minu
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {creditQPayRepayment ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-white/10 bg-[#242735] shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 p-6">
              <div className="min-w-0">
                <p className="text-xs font-black uppercase tracking-wider text-sky-300">
                  Credit Minu
                </p>
                <h3 className="mt-1 text-2xl font-black text-white">
                  Зээлийн Minu төлөлт
                </h3>
                <p className="mt-2 truncate text-sm font-semibold text-slate-400">
                  {creditQPayRepayment.credit.borrowerName} ·{" "}
                  {formatMoney(creditQPayRepayment.amount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCreditQPayRepayment(null);
                  setCreditQPayMessage("");
                  creditQPayFinalizedInvoiceRef.current = null;
                }}
                disabled={creditQPayFinalizing}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:text-white disabled:opacity-40"
                aria-label="Хаах"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-6 p-6 md:grid-cols-[280px_minmax(0,1fr)]">
              <div className="rounded-2xl bg-white p-5 text-slate-950">
                <div className="flex min-h-64 items-center justify-center rounded-xl border border-slate-100">
                  {creditQPayRepayment.invoice.qrImage ? (
                    <img
                      src={`data:image/png;base64,${creditQPayRepayment.invoice.qrImage}`}
                      alt="Minu QR"
                      className="h-60 w-60 object-contain"
                    />
                  ) : creditQPayRepayment.invoice.qrText ? (
                    <QrGenerator
                      value={creditQPayRepayment.invoice.qrText}
                      size={230}
                    />
                  ) : (
                    <QrCode className="h-16 w-16 text-slate-300" />
                  )}
                </div>
              </div>

              <div className="min-w-0">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                    <p className="text-xs font-black uppercase tracking-wider text-slate-500">
                      Дүн
                    </p>
                    <p className="mt-1 text-2xl font-black text-white">
                      {formatMoney(creditQPayRepayment.amount)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                    <p className="text-xs font-black uppercase tracking-wider text-slate-500">
                      Төлөв
                    </p>
                    <p
                      className={`mt-1 text-2xl font-black ${
                        creditQPayRepayment.invoice.status === "PAID"
                          ? "text-emerald-300"
                          : creditQPayRepayment.invoice.status === "EXPIRED"
                            ? "text-rose-300"
                            : "text-sky-300"
                      }`}
                    >
                      {creditQPayRepayment.invoice.status}
                    </p>
                  </div>
                </div>

                <div className="mt-4 rounded-xl border border-white/10 bg-[#1b1d2b] p-4">
                  <p className="text-xs font-black uppercase tracking-wider text-slate-500">
                    Invoice
                  </p>
                  <p className="mt-1 break-all font-mono text-xs font-bold text-slate-300">
                    {creditQPayRepayment.invoice.invoiceId}
                  </p>
                  <p className="mt-2 text-xs font-semibold text-slate-500">
                    Дуусах:{" "}
                    {new Date(
                      creditQPayRepayment.invoice.expiresAt,
                    ).toLocaleTimeString("mn-MN", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </div>

                {creditQPayRepayment.invoice.deepLinks?.length ? (
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    {creditQPayRepayment.invoice.deepLinks.map(
                      (link, index) => (
                        <a
                          key={`${link.link}-${index}`}
                          href={link.link}
                          target="_blank"
                          rel="noreferrer"
                          className="flex h-11 items-center justify-center rounded-lg border border-sky-300/30 bg-sky-300/10 px-3 text-sm font-black text-sky-100 hover:bg-sky-300 hover:text-slate-950"
                        >
                          {link.name || link.description || "Банк апп"}
                        </a>
                      ),
                    )}
                  </div>
                ) : null}

                <p
                  className={`mt-4 rounded-xl border px-4 py-3 text-sm font-bold leading-6 ${
                    creditQPayRepayment.invoice.status === "EXPIRED"
                      ? "border-rose-300/30 bg-rose-300/10 text-rose-100"
                      : creditQPayRepayment.invoice.status === "PAID"
                        ? "border-emerald-300/30 bg-emerald-300/10 text-emerald-100"
                        : "border-sky-300/30 bg-sky-300/10 text-sky-100"
                  }`}
                >
                  {creditQPayMessage ||
                    "Minu QR уншуулж зээлийн төлбөрөө төлнө үү."}
                </p>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      void checkCreditQPayRepaymentStatus(creditQPayRepayment)
                    }
                    disabled={
                      creditQPayChecking ||
                      creditQPayFinalizing ||
                      creditQPayRepayment.invoice.status !== "PENDING"
                    }
                    className="flex h-12 items-center justify-center gap-2 rounded-lg border border-white/10 text-sm font-black text-slate-100 hover:bg-white/5 disabled:cursor-not-allowed disabled:text-slate-600"
                  >
                    {creditQPayChecking || creditQPayFinalizing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    Төлбөр шалгах
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreditQPayRepayment(null);
                      setCreditQPayMessage("");
                      creditQPayFinalizedInvoiceRef.current = null;
                    }}
                    disabled={creditQPayFinalizing}
                    className="flex h-12 items-center justify-center rounded-lg bg-slate-100 text-sm font-black text-slate-950 hover:bg-white disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                  >
                    Хаах
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {!cashierOnly && productManagerOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="grid max-h-[92vh] w-full max-w-5xl grid-cols-[320px_minmax(0,1fr)] overflow-hidden rounded-2xl border border-white/10 bg-[#242735] shadow-2xl max-lg:grid-cols-1">
            <div className="border-r border-white/10 p-5 max-lg:border-b max-lg:border-r-0">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-sky-300">
                    Restaurant menu
                  </p>
                  <h3 className="mt-1 text-2xl font-black text-white">
                    Хоол нэмэх
                  </h3>
                  <p className="mt-2 text-sm font-semibold leading-6 text-slate-400">
                    Байгууллагын active product-ууд касс дээр шууд харагдана.
                    Энд зөвхөн байхгүй хоолыг шинээр үүсгэнэ.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setProductManagerOpen(false)}
                  disabled={productManagerSaving}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:text-white disabled:opacity-40"
                  aria-label="Хаах"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-2">
                {[{ value: "new" as const, label: "Шинээр" }].map((mode) => (
                  <button
                    key={mode.value}
                    type="button"
                    onClick={() => {
                      setProductManagerMode(mode.value);
                      setCatalogError("");
                    }}
                    disabled={productManagerSaving}
                    className={`h-10 rounded-lg border text-sm font-black transition ${
                      productManagerMode === mode.value
                        ? "border-sky-400 bg-sky-400 text-white"
                        : "border-white/10 text-slate-300 hover:border-sky-400/50 hover:text-white"
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <div className="mt-5 space-y-3">
                <label className="block">
                  <span className="text-xs font-black uppercase tracking-wider text-slate-500">
                    Ангилал
                  </span>
                  <select
                    value={menuProductCategory}
                    onChange={(event) =>
                      setMenuProductCategory(event.target.value)
                    }
                    disabled={productManagerSaving}
                    className="mt-2 h-11 w-full rounded-lg border border-white/10 bg-[#11131d] px-3 text-sm font-bold text-slate-100 outline-none focus:border-sky-400/70"
                  >
                    {menuCategories.map((category) => (
                      <option key={category.code} value={category.code}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-black uppercase tracking-wider text-slate-500">
                    Гал тогооны хэсэг
                  </span>
                  <select
                    value={menuProductStation}
                    onChange={(event) =>
                      setMenuProductStation(
                        event.target.value as RestaurantKitchenStation,
                      )
                    }
                    disabled={productManagerSaving}
                    className="mt-2 h-11 w-full rounded-lg border border-white/10 bg-[#11131d] px-3 text-sm font-bold text-slate-100 outline-none focus:border-sky-400/70"
                  >
                    {restaurantKitchenStations.map((station) => (
                      <option key={station.value} value={station.value}>
                        {station.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs font-black uppercase tracking-wider text-slate-500">
                    Бэлтгэх минут
                  </span>
                  <input
                    value={menuProductPreparationMinutes}
                    onChange={(event) =>
                      setMenuProductPreparationMinutes(event.target.value)
                    }
                    inputMode="numeric"
                    disabled={productManagerSaving}
                    className="mt-2 h-11 w-full rounded-lg border border-white/10 bg-[#11131d] px-3 text-sm font-bold text-slate-100 outline-none focus:border-sky-400/70"
                  />
                </label>
              </div>

              {catalogError ? (
                <p className="mt-4 rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-xs font-bold leading-5 text-rose-200">
                  {catalogError}
                </p>
              ) : null}
            </div>

            <div className="min-h-0 overflow-y-auto p-5">
              {productManagerMode === "existing" ? (
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h4 className="text-xl font-black text-white">
                        Байгаа бүтээгдэхүүнээс нэмэх
                      </h4>
                      <p className="mt-1 text-sm font-semibold text-slate-400">
                        Менюд ороогүй product-ийг сонгоод restaurant item
                        болгоно.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadCatalogProducts()}
                      disabled={catalogLoading || productManagerSaving}
                      className="flex h-10 items-center gap-2 rounded-lg border border-white/10 px-3 text-sm font-black text-slate-200 hover:bg-white/5 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-4 w-4 ${
                          catalogLoading ? "animate-spin" : ""
                        }`}
                      />
                      Шинэчлэх
                    </button>
                  </div>

                  <label className="mt-4 flex h-12 items-center gap-3 rounded-xl border border-white/10 bg-[#11131d] px-4">
                    <Search className="h-4 w-4 text-slate-500" />
                    <input
                      value={productSearch}
                      onChange={(event) => setProductSearch(event.target.value)}
                      placeholder="Product нэр, SKU, barcode хайх..."
                      className="h-full min-w-0 flex-1 bg-transparent text-sm font-semibold text-slate-100 outline-none placeholder:text-slate-600"
                    />
                  </label>

                  <div className="mt-4 max-h-[58vh] space-y-2 overflow-y-auto pr-1">
                    {catalogLoading ? (
                      <div className="flex h-36 items-center justify-center gap-2 text-sm font-bold text-slate-500">
                        <Loader2 className="h-5 w-5 animate-spin" />
                        Бүтээгдэхүүн ачаалж байна...
                      </div>
                    ) : availableCatalogProducts.length === 0 ? (
                      <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-white/10 text-center">
                        <ChefHat className="h-8 w-8 text-slate-600" />
                        <p className="mt-3 text-sm font-bold text-slate-300">
                          Нэмэх боломжтой product олдсонгүй.
                        </p>
                        <button
                          type="button"
                          onClick={() => setProductManagerMode("new")}
                          className="mt-3 h-9 rounded-lg bg-sky-400 px-4 text-sm font-black text-white"
                        >
                          Шинээр үүсгэх
                        </button>
                      </div>
                    ) : (
                      availableCatalogProducts.map((product) => (
                        <div
                          key={product.id}
                          className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-black text-white">
                              {product.name}
                            </p>
                            <p className="mt-1 text-xs font-semibold text-slate-500">
                              {formatMoney(product.price)} · үлдэгдэл{" "}
                              {product.stockQty}
                              {product.sku ? ` · SKU ${product.sku}` : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void handleEnableMenuProduct(product)
                            }
                            disabled={productManagerSaving}
                            className="flex h-10 shrink-0 items-center gap-2 rounded-lg bg-sky-400 px-3 text-sm font-black text-white hover:bg-sky-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                          >
                            {productManagerSaving ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Plus className="h-4 w-4" />
                            )}
                            Менюд
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : (
                <form onSubmit={handleCreateMenuProduct} className="space-y-4">
                  <div>
                    <h4 className="text-xl font-black text-white">
                      Шинэ хоол үүсгэх
                    </h4>
                    <p className="mt-1 text-sm font-semibold text-slate-400">
                      Product catalog дээр үүсээд restaurant menu-д шууд орно.
                    </p>
                  </div>

                  <label className="block">
                    <span className="text-sm font-bold text-slate-300">
                      Хоолны нэр
                    </span>
                    <input
                      value={newProductName}
                      onChange={(event) =>
                        setNewProductName(event.target.value)
                      }
                      placeholder="Жишээ: Chicken burger"
                      autoFocus
                      disabled={productManagerSaving}
                      className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-[#11131d] px-4 text-sm font-semibold text-slate-100 outline-none placeholder:text-slate-600 focus:border-sky-400/70 disabled:opacity-60"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-sm font-bold text-slate-300">
                        Үнэ
                      </span>
                      <input
                        value={newProductPrice}
                        onChange={(event) =>
                          setNewProductPrice(event.target.value)
                        }
                        inputMode="decimal"
                        placeholder="0"
                        disabled={productManagerSaving}
                        className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-[#11131d] px-4 text-sm font-semibold text-slate-100 outline-none placeholder:text-slate-600 focus:border-sky-400/70 disabled:opacity-60"
                      />
                    </label>

                    <label className="block">
                      <span className="text-sm font-bold text-slate-300">
                        Үлдэгдэл / порц
                      </span>
                      <input
                        value={newProductStock}
                        onChange={(event) =>
                          setNewProductStock(event.target.value)
                        }
                        inputMode="numeric"
                        disabled={productManagerSaving}
                        className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-[#11131d] px-4 text-sm font-semibold text-slate-100 outline-none focus:border-sky-400/70 disabled:opacity-60"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setProductManagerOpen(false)}
                      disabled={productManagerSaving}
                      className="flex h-12 items-center justify-center rounded-lg border border-white/10 text-sm font-black text-slate-200 transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Болих
                    </button>
                    <button
                      type="submit"
                      disabled={productManagerSaving}
                      className="flex h-12 items-center justify-center gap-2 rounded-lg bg-sky-400 text-sm font-black text-white transition hover:bg-sky-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                    >
                      {productManagerSaving ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                      Үүсгээд нэмэх
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {tableManagerOpen ? (
        <RestaurantDialog
          title={
            tableToRemove
              ? `Ширээ ${tableToRemove.label} хасах уу?`
              : "Ширээ засах"
          }
          busy={tableCreating || tableRemoving}
          onClose={() =>
            tableToRemove ? setTableToRemove(null) : setTableManagerOpen(false)
          }
        >
          {tableToRemove ? (
            <>
              <p className="text-sm leading-6 text-slate-300">
                Энэ ширээ зураглалаас хасагдаж, QR меню холбоос нь ажиллахгүй
                болно. Өмнөх захиалга, борлуулалтын түүх хадгалагдана.
              </p>
              {tableRemoveError ? (
                <p
                  role="alert"
                  className="mt-4 rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-sm text-rose-200"
                >
                  {tableRemoveError}
                </p>
              ) : null}
              <div className="mt-5 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={tableRemoving}
                  onClick={() => setTableToRemove(null)}
                  className="h-11 rounded-lg border border-white/10 text-sm font-bold text-slate-200 disabled:opacity-50"
                >
                  Болих
                </button>
                <button
                  type="button"
                  disabled={tableRemoving}
                  onClick={() => void handleRemoveTable()}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-rose-500 text-sm font-bold text-white hover:bg-rose-400 disabled:opacity-50"
                >
                  {tableRemoving ? (
                    <Loader2
                      aria-hidden="true"
                      className="h-4 w-4 animate-spin"
                    />
                  ) : (
                    <Trash2 aria-hidden="true" className="h-4 w-4" />
                  )}
                  {tableRemoving ? "Хасаж байна…" : "Ширээ хасах"}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="mb-4 text-sm leading-6 text-slate-300">
                Эндээс ширээ нэмэх, хасах боломжтой. Захиалгатай ширээг эхлээд
                чөлөөлнө үү.
              </p>
              {tableManagerNotice ? (
                <p
                  role="status"
                  className="mb-4 rounded-lg border border-emerald-300/30 bg-emerald-300/10 px-3 py-2 text-sm font-semibold text-emerald-200"
                >
                  {tableManagerNotice}
                </p>
              ) : null}
              <ul
                aria-label="Ширээний жагсаалт"
                className="max-h-60 space-y-2 overflow-y-auto pr-1"
              >
                {diningTables.map((table) => {
                  const occupied =
                    table.status !== "FREE" ||
                    Boolean(table.currentTicket) ||
                    (table.id === selectedTable.id && ticketLines.length > 0);
                  return (
                    <li
                      key={table.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#0d1c2d] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="break-words text-sm font-bold text-white">
                          {table.label}
                        </p>
                        <p className="mt-1 text-xs text-slate-400">
                          {table.zone} · {table.seats} суудал ·{" "}
                          {occupied ? "Захиалгатай" : "Сул"}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label={`Ширээ ${table.label} хасах`}
                        disabled={occupied || tablesLoading || tableCreating}
                        title={
                          occupied
                            ? "Эхлээд захиалгыг дуусгаж, ширээг чөлөөлнө үү"
                            : "Ширээ хасах"
                        }
                        onClick={() => {
                          if (!selectedRegister) return;
                          setTableRemoveError("");
                          setTableToRemove({
                            id: table.id,
                            label: table.label,
                            branchId: selectedRegister.branchId,
                          });
                        }}
                        className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 text-xs font-bold text-rose-200 hover:bg-rose-300/20 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Trash2 aria-hidden="true" className="h-4 w-4" />
                        Хасах
                      </button>
                    </li>
                  );
                })}
              </ul>
              {diningTables.length === 0 ? (
                <p className="text-sm text-slate-400">
                  Ширээ байхгүй. Доорх хэсгээс шинэ ширээ нэмнэ үү.
                </p>
              ) : null}
              <form
                onSubmit={handleCreateTable}
                className="mt-5 border-t border-white/10 pt-5"
              >
                <h3 className="mb-4 text-base font-bold text-white">
                  Ширээ нэмэх
                </h3>
                <div className="space-y-4">
                  <label className="block">
                    <span className="text-sm font-bold text-slate-300">
                      Ширээний нэр
                    </span>
                    <input
                      value={newTableLabel}
                      onChange={(event) => setNewTableLabel(event.target.value)}
                      placeholder="Жишээ: A5, VIP 2"
                      required
                      maxLength={40}
                      disabled={tableCreating}
                      className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-[#11131d] px-4 text-sm font-semibold text-slate-100 outline-none placeholder:text-slate-600 focus:border-sky-400/70 disabled:opacity-60"
                    />
                  </label>

                  <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-3">
                    <label className="block">
                      <span className="text-sm font-bold text-slate-300">
                        Бүс / заал
                      </span>
                      <input
                        value={newTableZone}
                        onChange={(event) => setNewTableZone(event.target.value)}
                        placeholder="Гол заал"
                        maxLength={60}
                        disabled={tableCreating}
                        className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-[#11131d] px-4 text-sm font-semibold text-slate-100 outline-none placeholder:text-slate-600 focus:border-sky-400/70 disabled:opacity-60"
                      />
                    </label>

                    <label className="block">
                      <span className="text-sm font-bold text-slate-300">
                        Суудал
                      </span>
                      <input
                        value={newTableSeats}
                        onChange={(event) => setNewTableSeats(event.target.value)}
                        type="number"
                        min={1}
                        max={99}
                        step={1}
                        required
                        inputMode="numeric"
                        disabled={tableCreating}
                        className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-[#11131d] px-4 text-sm font-semibold text-slate-100 outline-none focus:border-sky-400/70 disabled:opacity-60"
                      />
                    </label>
                  </div>

                  {tableCreateError ? (
                    <p
                      role="alert"
                      className="rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-xs font-bold leading-5 text-rose-200"
                    >
                      {tableCreateError}
                    </p>
                  ) : null}

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setTableManagerOpen(false)}
                      disabled={tableCreating}
                      className="flex h-12 items-center justify-center rounded-lg border border-white/10 text-sm font-black text-slate-200 transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Хаах
                    </button>
                    <button
                      type="submit"
                      disabled={tableCreating}
                      className="flex h-12 items-center justify-center gap-2 rounded-lg bg-sky-400 text-sm font-black text-white transition hover:bg-sky-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                    >
                      {tableCreating ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                      Нэмэх
                    </button>
                  </div>
                </div>
              </form>
            </>
          )}
        </RestaurantDialog>
      ) : null}

      {qrModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="grid max-h-[92vh] w-full max-w-5xl grid-cols-[320px_minmax(0,1fr)] overflow-hidden rounded-2xl border border-white/10 bg-[#242735] shadow-2xl max-lg:grid-cols-1">
            <div className="min-h-0 border-r border-white/10 p-5 max-lg:border-b max-lg:border-r-0">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-emerald-300">
                    QR menu
                  </p>
                  <h3 className="mt-1 text-2xl font-black text-white">
                    Сонгосон ширээний QR
                  </h3>
                  <p className="mt-2 text-sm font-semibold text-slate-400">
                    Энэ ширээний нэг QR-г хэвлээд бодит ширээн дээр байрлуулна.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQrModalOpen(false)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:text-white"
                  aria-label="Хаах"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-5 max-h-[58vh] space-y-2 overflow-y-auto pr-1 max-lg:max-h-52">
                {diningTables.map((table) => {
                  const isActive = table.id === qrSelectedTable.id;
                  const loadingQr = qrLoadingTableId === table.id;
                  const hasQr = Boolean(
                    qrTokensByTableId[table.id] || table.qrToken,
                  );

                  return (
                    <button
                      key={table.id}
                      type="button"
                      onClick={() => {
                        setQrSelectedTableId(table.id);
                        setQrError("");
                        void ensureQrTokenForTable(table);
                      }}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-3 text-left transition ${
                        isActive
                          ? "border-emerald-300 bg-emerald-300/10 text-white"
                          : "border-white/10 bg-white/[0.03] text-slate-200 hover:border-emerald-300/50"
                      }`}
                    >
                      <span>
                        <span className="block text-sm font-black">
                          Ширээ {table.label}
                        </span>
                        <span className="mt-0.5 block text-xs font-semibold text-slate-500">
                          {table.zone} · {table.seats} суудал
                        </span>
                      </span>
                      {loadingQr ? (
                        <Loader2 className="h-4 w-4 animate-spin text-emerald-300" />
                      ) : hasQr ? (
                        <QrCode className="h-4 w-4 text-emerald-300" />
                      ) : (
                        <Plus className="h-4 w-4 text-slate-500" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="min-h-0 overflow-y-auto p-6">
              <div className="rounded-2xl border border-white/10 bg-[#1b1d2b] p-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-slate-400">
                      QR дээрх ширээ
                    </p>
                    <h4 className="mt-1 text-3xl font-black text-white">
                      {qrSelectedTable.id
                        ? `Ширээ ${qrSelectedTable.label}`
                        : "Ширээ сонгоно уу"}
                    </h4>
                    <p className="mt-2 text-sm font-semibold text-slate-400">
                      Scan хийхэд энэ ширээний web menu нээгдэнэ.
                    </p>
                  </div>
                  <span className="rounded-xl bg-emerald-300/10 px-3 py-1 text-xs font-black text-emerald-200">
                    /menu/token
                  </span>
                </div>

                <div className="mt-6 grid grid-cols-[260px_minmax(0,1fr)] gap-5 max-md:grid-cols-1">
                  <div
                    ref={qrPrintRef}
                    className="flex min-h-72 flex-col items-center justify-center rounded-2xl bg-white p-5 text-slate-950"
                  >
                    {qrMenuUrl ? (
                      <p className="qr-note mb-4 text-center text-lg font-bold leading-6 text-slate-950">
                        QR уншуулан захиалгаа өгнө үү
                      </p>
                    ) : null}
                    {qrSelectedTable.id &&
                    qrLoadingTableId === qrSelectedTable.id ? (
                      <Loader2 className="h-10 w-10 animate-spin text-slate-400" />
                    ) : qrMenuUrl ? (
                      <QrGenerator value={qrMenuUrl} size={220} />
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          void ensureQrTokenForTable(qrSelectedTable)
                        }
                        disabled={!qrSelectedTable.id}
                        className="rounded-xl bg-slate-950 px-4 py-3 text-sm font-black text-white disabled:opacity-50"
                      >
                        QR үүсгэх
                      </button>
                    )}
                  </div>

                  <div className="min-w-0">
                    <label className="block">
                      <span className="text-sm font-bold text-slate-300">
                        QR menu URL
                      </span>
                      <input
                        value={qrMenuUrl}
                        readOnly
                        placeholder="QR token үүсээгүй байна"
                        className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-[#11131d] px-4 text-sm font-semibold text-slate-100 outline-none"
                      />
                    </label>

                    {qrError ? (
                      <p className="mt-3 rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-xs font-bold leading-5 text-rose-200">
                        {qrError}
                      </p>
                    ) : null}

                    <div className="mt-4 grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => void copyQrMenuUrl()}
                        disabled={!qrMenuUrl}
                        className="flex h-12 items-center justify-center gap-2 rounded-lg border border-white/10 text-sm font-black text-slate-100 transition hover:bg-white/5 disabled:cursor-not-allowed disabled:text-slate-600"
                      >
                        <QrCode className="h-4 w-4" />
                        Link хуулах
                      </button>
                      <button
                        type="button"
                        onClick={printQrMenu}
                        disabled={!qrMenuUrl}
                        className="flex h-12 items-center justify-center gap-2 rounded-lg bg-emerald-300 text-sm font-black text-slate-950 transition hover:bg-emerald-200 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                      >
                        <Printer className="h-4 w-4" />
                        Хэвлэх
                      </button>
                    </div>

                    <div className="mt-5 rounded-xl border border-sky-300/20 bg-sky-300/10 p-4 text-sm font-semibold leading-6 text-sky-100">
                      QR захиалга шууд гал тогооны дэлгэц рүү илгээгдэж, касс
                      дээр тухайн ширээний active order болж харагдана.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {qpayCheckout ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-white/10 bg-[#242735] shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 p-6">
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-sky-300">
                  Minu payment
                </p>
                <h3 className="mt-1 text-2xl font-black text-white">
                  Minu төлбөр
                </h3>
                <p className="mt-2 text-sm font-semibold text-slate-400">
                  Ширээ {qpayCheckout.tableLabel} ·{" "}
                  {formatMoney(qpayCheckout.amount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setQpayCheckout(null);
                  setQpayMessage("");
                  qpayFinalizedInvoiceRef.current = null;
                }}
                disabled={qpayFinalizing}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:text-white disabled:opacity-40"
                aria-label="Хаах"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-6 p-6 md:grid-cols-[280px_minmax(0,1fr)]">
              <div className="rounded-2xl bg-white p-5 text-slate-950">
                <div className="flex min-h-64 items-center justify-center rounded-xl border border-slate-100">
                  {qpayCheckout.invoice.qrImage ? (
                    <img
                      src={`data:image/png;base64,${qpayCheckout.invoice.qrImage}`}
                      alt="Minu QR"
                      className="h-60 w-60 object-contain"
                    />
                  ) : qpayCheckout.invoice.qrText ? (
                    <QrGenerator
                      value={qpayCheckout.invoice.qrText}
                      size={230}
                    />
                  ) : (
                    <QrCode className="h-16 w-16 text-slate-300" />
                  )}
                </div>
              </div>

              <div className="min-w-0">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                    <p className="text-xs font-black uppercase tracking-wider text-slate-500">
                      Дүн
                    </p>
                    <p className="mt-1 text-2xl font-black text-white">
                      {formatMoney(qpayCheckout.amount)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                    <p className="text-xs font-black uppercase tracking-wider text-slate-500">
                      Төлөв
                    </p>
                    <p
                      className={`mt-1 text-2xl font-black ${
                        qpayCheckout.invoice.status === "PAID"
                          ? "text-emerald-300"
                          : qpayCheckout.invoice.status === "EXPIRED"
                            ? "text-rose-300"
                            : "text-sky-300"
                      }`}
                    >
                      {qpayCheckout.invoice.status}
                    </p>
                  </div>
                </div>

                <div className="mt-4 rounded-xl border border-white/10 bg-[#1b1d2b] p-4">
                  <p className="text-xs font-black uppercase tracking-wider text-slate-500">
                    Invoice
                  </p>
                  <p className="mt-1 break-all font-mono text-xs font-bold text-slate-300">
                    {qpayCheckout.invoice.invoiceId}
                  </p>
                  <p className="mt-2 text-xs font-semibold text-slate-500">
                    Дуусах:{" "}
                    {new Date(
                      qpayCheckout.invoice.expiresAt,
                    ).toLocaleTimeString("mn-MN", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </div>

                {qpayCheckout.invoice.deepLinks?.length ? (
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    {qpayCheckout.invoice.deepLinks.map((link, index) => (
                      <a
                        key={`${link.link}-${index}`}
                        href={link.link}
                        target="_blank"
                        rel="noreferrer"
                        className="flex h-11 items-center justify-center rounded-lg border border-sky-300/30 bg-sky-300/10 px-3 text-sm font-black text-sky-100 hover:bg-sky-300 hover:text-slate-950"
                      >
                        {link.name || link.description || "Банк апп"}
                      </a>
                    ))}
                  </div>
                ) : null}

                <p
                  className={`mt-4 rounded-xl border px-4 py-3 text-sm font-bold leading-6 ${
                    qpayCheckout.invoice.status === "EXPIRED"
                      ? "border-rose-300/30 bg-rose-300/10 text-rose-100"
                      : qpayCheckout.invoice.status === "PAID"
                        ? "border-emerald-300/30 bg-emerald-300/10 text-emerald-100"
                        : "border-sky-300/30 bg-sky-300/10 text-sky-100"
                  }`}
                >
                  {qpayMessage || "Minu QR уншуулж төлбөрөө төлнө үү."}
                </p>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => void checkQPayCheckoutStatus(qpayCheckout)}
                    disabled={
                      qpayChecking ||
                      qpayFinalizing ||
                      qpayCheckout.invoice.status !== "PENDING"
                    }
                    className="flex h-12 items-center justify-center gap-2 rounded-lg border border-white/10 text-sm font-black text-slate-100 hover:bg-white/5 disabled:cursor-not-allowed disabled:text-slate-600"
                  >
                    {qpayChecking || qpayFinalizing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    Төлбөр шалгах
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQpayCheckout(null);
                      setQpayMessage("");
                      qpayFinalizedInvoiceRef.current = null;
                    }}
                    disabled={qpayFinalizing}
                    className="flex h-12 items-center justify-center gap-2 rounded-lg bg-slate-100 text-sm font-black text-slate-950 hover:bg-white disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                  >
                    {qpayCheckout.invoice.status === "EXPIRED"
                      ? "Дахин үүсгэх"
                      : "Хаах"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {showOpenShift && selectedRegister && !shift ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#242735] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-emerald-300">
                  POS ээлж
                </p>
                <h3 className="mt-1 text-2xl font-black text-white">
                  Ээлж нээх
                </h3>
                <p className="mt-2 text-sm font-semibold text-slate-400">
                  {selectedRegister.branch.name} ·{" "}
                  {selectedRegister.label || selectedRegister.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOpenShift(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:text-white"
                aria-label="Хаах"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <label className="mt-6 block">
              <span className="text-sm font-bold text-slate-300">
                Эхлэх бэлэн мөнгө
              </span>
              <input
                type="number"
                min="0"
                step="100"
                value={openingCash}
                onChange={(event) => setOpeningCash(event.target.value)}
                className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-[#1b1d2b] px-4 text-lg font-black tabular-nums text-white outline-none focus:border-emerald-300"
              />
            </label>

            <button
              type="button"
              onClick={() => void handleOpenShift()}
              disabled={shiftSubmitting}
              className="mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-emerald-400 font-black text-slate-950 hover:bg-emerald-300 disabled:opacity-60"
            >
              {shiftSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : null}
              Ээлж нээх
            </button>
          </div>
        </div>
      ) : null}

      {showShiftHistory ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#242735] shadow-2xl">
            <div className="flex shrink-0 flex-wrap items-start justify-between gap-4 border-b border-white/10 px-6 py-4">
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-violet-300">
                  POS ээлж
                </p>
                <h3 className="mt-1 text-2xl font-black text-white">
                  Хаалтын түүх
                </h3>
                <p className="mt-2 text-sm font-semibold text-slate-400">
                  {selectedRegister?.branch.name || "Бүх салбар"} ·{" "}
                  {selectedShiftHistoryRange.description}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadShiftHistory()}
                  disabled={shiftHistoryLoading}
                  className="flex h-9 items-center gap-2 rounded-lg border border-white/10 px-3 text-xs font-black text-slate-200 hover:border-violet-300 hover:text-violet-200 disabled:opacity-60"
                >
                  {shiftHistoryLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  Шинэчлэх
                </button>
                <button
                  type="button"
                  onClick={() => setShowShiftHistory(false)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:text-white"
                  aria-label="Хаах"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div className="flex flex-wrap gap-2">
                {SHIFT_HISTORY_RANGE_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setShiftHistoryRange(option.id)}
                    className={`h-9 rounded-lg px-3 text-xs font-black transition ${
                      shiftHistoryRange === option.id
                        ? "bg-violet-300 text-slate-950"
                        : "border border-white/10 text-slate-300 hover:border-violet-300 hover:text-violet-100"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              {shiftHistoryError ? (
                <div className="rounded-xl border border-rose-300/40 bg-rose-300/10 px-4 py-3 text-sm font-bold text-rose-100">
                  {shiftHistoryError}
                </div>
              ) : null}

              <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
                {[
                  ["Хаалт", shiftHistory.length],
                  ["Баримт", shiftHistoryTotals.salesCount],
                  ["Нийт", shiftHistoryTotals.totalSales],
                  ["Бэлэн", shiftHistoryTotals.cashSales],
                  ["Карт", shiftHistoryTotals.cardSales],
                  ["Minu", shiftHistoryTotals.qpaySales],
                ].map(([label, value]) => (
                  <div
                    key={String(label)}
                    className="rounded-xl border border-white/10 bg-[#1b1d2b] px-4 py-3"
                  >
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                      {label}
                    </p>
                    <p className="mt-1 text-lg font-black tabular-nums text-white">
                      {label === "Хаалт" || label === "Баримт"
                        ? Number(value).toLocaleString("mn-MN")
                        : formatMoney(Number(value) || 0)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid min-h-0 gap-4 lg:grid-cols-[1fr_1.2fr]">
                <section className="min-h-0 rounded-2xl border border-white/10 bg-[#1b1d2b]">
                  <div className="border-b border-white/10 px-4 py-3">
                    <p className="text-sm font-black text-white">Хаалтууд</p>
                  </div>
                  <div className="max-h-[52vh] overflow-y-auto p-2">
                    {shiftHistoryLoading ? (
                      <div className="flex h-40 items-center justify-center text-slate-400">
                        <Loader2 className="h-5 w-5 animate-spin" />
                      </div>
                    ) : shiftHistory.length === 0 ? (
                      <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-white/10 text-center text-sm font-bold text-slate-500">
                        Хаалтын түүх алга байна.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {shiftHistory.map((item) => {
                          const selected = item.id === selectedShiftHistory?.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setSelectedShiftHistoryId(item.id)}
                              className={`w-full rounded-xl border px-4 py-3 text-left transition ${
                                selected
                                  ? "border-violet-300 bg-violet-300/15"
                                  : "border-white/10 bg-[#242735] hover:border-violet-300/60"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <p className="font-black text-white">
                                    {formatReceiptDate(
                                      item.closedAt || item.openedAt,
                                    )}
                                  </p>
                                  <p className="mt-1 text-xs font-semibold text-slate-500">
                                    {item.registerName || "POS касс"} ·{" "}
                                    {item.cashierName || "Кассчин"}
                                  </p>
                                </div>
                                <span
                                  className={`rounded-full px-2 py-1 text-[10px] font-black ${
                                    item.cashDifference
                                      ? "bg-rose-300/15 text-rose-200"
                                      : "bg-emerald-300/15 text-emerald-200"
                                  }`}
                                >
                                  Зөрүү {formatMoney(item.cashDifference || 0)}
                                </span>
                              </div>
                              <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold text-slate-400">
                                <span>Нийт {formatMoney(item.totalSales)}</span>
                                <span>Бэлэн {formatMoney(item.cashSales)}</span>
                                <span>Баримт {item.salesCount}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </section>

                <section className="rounded-2xl border border-white/10 bg-[#1b1d2b] p-4">
                  {selectedShiftHistory ? (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-black uppercase tracking-wider text-violet-300">
                            Дэлгэрэнгүй
                          </p>
                          <h4 className="mt-1 text-xl font-black text-white">
                            {formatReceiptDate(
                              selectedShiftHistory.closedAt ||
                                selectedShiftHistory.openedAt,
                            )}
                          </h4>
                          <p className="mt-1 text-sm font-semibold text-slate-400">
                            Нээсэн:{" "}
                            {formatReceiptDate(selectedShiftHistory.openedAt)}
                          </p>
                        </div>
                        <span className="rounded-full bg-slate-950/40 px-3 py-1 text-xs font-black text-slate-300">
                          {selectedShiftHistory.branchName} ·{" "}
                          {selectedShiftHistory.registerName || "POS касс"}
                        </span>
                      </div>

                      <div className="grid gap-2 sm:grid-cols-2">
                        {[
                          ["Эхлэх мөнгө", selectedShiftHistory.openingCash],
                          [
                            "Тооцоолсон бэлэн",
                            selectedShiftHistory.expectedCash,
                          ],
                          [
                            "Тоолсон бэлэн",
                            selectedShiftHistory.closingCash || 0,
                          ],
                          ["Зөрүү", selectedShiftHistory.cashDifference || 0],
                          ["Орлого", selectedShiftHistory.paidIn],
                          ["Зарлага", selectedShiftHistory.paidOut],
                        ].map(([label, value]) => {
                          const isDifference = label === "Зөрүү";
                          const numericValue = Number(value) || 0;
                          return (
                            <div
                              key={String(label)}
                              className="rounded-xl border border-white/10 bg-[#242735] px-4 py-3"
                            >
                              <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                                {label}
                              </p>
                              <p
                                className={`mt-1 text-base font-black tabular-nums ${
                                  isDifference && numericValue !== 0
                                    ? "text-rose-300"
                                    : "text-white"
                                }`}
                              >
                                {formatMoney(numericValue)}
                              </p>
                            </div>
                          );
                        })}
                      </div>

                      <div className="rounded-xl border border-white/10 bg-[#242735] p-4">
                        <p className="text-sm font-black text-white">
                          Борлуулалтын задаргаа
                        </p>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                          {[
                            [
                              "Нийт борлуулалт",
                              selectedShiftHistory.totalSales,
                            ],
                            ["Бэлэн", selectedShiftHistory.cashSales],
                            ["Карт", selectedShiftHistory.cardSales],
                            ["Minu", selectedShiftHistory.qpaySales],
                            ["Зээл", selectedShiftHistory.creditSales],
                            ["Холимог", selectedShiftHistory.mixedSales],
                          ].map(([label, value]) => (
                            <div
                              key={String(label)}
                              className="flex items-center justify-between gap-3 text-sm"
                            >
                              <span className="font-bold text-slate-400">
                                {label}
                              </span>
                              <span className="font-black text-white">
                                {formatMoney(Number(value) || 0)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {selectedShiftHistory.cashCount?.length ? (
                        <div className="rounded-xl border border-white/10 bg-[#242735] p-4">
                          <p className="text-sm font-black text-white">
                            Дэвсгэртээр тоолсон
                          </p>
                          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {selectedShiftHistory.cashCount
                              .filter((item) => item.count > 0)
                              .map((item) => (
                                <div
                                  key={item.denomination}
                                  className="flex items-center justify-between rounded-lg bg-slate-950/30 px-3 py-2 text-xs"
                                >
                                  <span className="font-bold text-slate-400">
                                    {formatMoney(item.denomination)} ×{" "}
                                    {item.count}
                                  </span>
                                  <span className="font-black text-white">
                                    {formatMoney(item.total)}
                                  </span>
                                </div>
                              ))}
                          </div>
                        </div>
                      ) : null}

                      {selectedShiftHistory.note ? (
                        <div className="rounded-xl border border-white/10 bg-[#242735] p-4">
                          <p className="text-xs font-black uppercase tracking-wider text-slate-500">
                            Тэмдэглэл
                          </p>
                          <p className="mt-2 text-sm font-semibold text-slate-200">
                            {formatPaymentBranding(selectedShiftHistory.note)}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="flex h-72 items-center justify-center text-sm font-bold text-slate-500">
                      Сонгосон хаалт алга байна.
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {salesHistoryOpen ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#242735] shadow-2xl">
            <div className="flex shrink-0 flex-wrap items-start justify-between gap-4 border-b border-white/10 px-6 py-4">
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-cyan-300">
                  POS борлуулалт
                </p>
                <h3 className="mt-1 text-2xl font-black text-white">
                  Борлуулалтын түүх
                </h3>
                <p className="mt-2 text-sm font-semibold text-slate-400">
                  {selectedRegister?.branch.name || "Бүх салбар"} ·{" "}
                  {selectedSalesHistoryRange.description}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadSalesHistory()}
                  disabled={salesHistoryLoading}
                  className="flex h-9 items-center gap-2 rounded-lg border border-white/10 px-3 text-xs font-black text-slate-200 hover:border-cyan-300 hover:text-cyan-200 disabled:opacity-60"
                >
                  {salesHistoryLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  Шинэчлэх
                </button>
                <button
                  type="button"
                  onClick={() => setSalesHistoryOpen(false)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:text-white"
                  aria-label="Хаах"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div className="flex flex-wrap gap-2">
                {SALES_HISTORY_RANGE_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setSalesHistoryRange(option.id)}
                    className={`h-9 rounded-lg px-3 text-xs font-black transition ${
                      salesHistoryRange === option.id
                        ? "bg-cyan-300 text-slate-950"
                        : "border border-white/10 text-slate-300 hover:border-cyan-300 hover:text-cyan-100"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              {salesHistoryError ? (
                <div className="rounded-xl border border-rose-300/40 bg-rose-300/10 px-4 py-3 text-sm font-bold text-rose-100">
                  {salesHistoryError}
                </div>
              ) : null}

              <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
                {[
                  ["Олдсон", salesHistoryTotal],
                  ["Харагдаж буй", salesHistory.length],
                  ["Нийт", salesHistoryTotals.totalSales],
                  ["Бэлэн", salesHistoryTotals.cashSales],
                  ["Карт", salesHistoryTotals.cardSales],
                  ["Minu", salesHistoryTotals.qpaySales],
                ].map(([label, value]) => (
                  <div
                    key={String(label)}
                    className="rounded-xl border border-white/10 bg-[#1b1d2b] px-4 py-3"
                  >
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                      {label}
                    </p>
                    <p className="mt-1 text-lg font-black tabular-nums text-white">
                      {label === "Олдсон" || label === "Харагдаж буй"
                        ? Number(value).toLocaleString("mn-MN")
                        : formatMoney(Number(value) || 0)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid min-h-0 gap-4 lg:grid-cols-[1fr_1.2fr]">
                <section className="min-h-0 rounded-2xl border border-white/10 bg-[#1b1d2b]">
                  <div className="border-b border-white/10 px-4 py-3">
                    <p className="text-sm font-black text-white">Баримтууд</p>
                  </div>
                  <div className="max-h-[52vh] overflow-y-auto p-2">
                    {salesHistoryLoading ? (
                      <div className="flex h-40 items-center justify-center text-slate-400">
                        <Loader2 className="h-5 w-5 animate-spin" />
                      </div>
                    ) : salesHistory.length === 0 ? (
                      <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-white/10 text-center text-sm font-bold text-slate-500">
                        Борлуулалтын түүх алга байна.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {salesHistory.map((sale) => {
                          const selected = sale.id === selectedSalesHistory?.id;
                          return (
                            <button
                              key={sale.id}
                              type="button"
                              onClick={() => setSelectedSaleHistoryId(sale.id)}
                              className={`w-full rounded-xl border px-4 py-3 text-left transition ${
                                selected
                                  ? "border-cyan-300 bg-cyan-300/15"
                                  : "border-white/10 bg-[#242735] hover:border-cyan-300/60"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div>
                                  <p className="font-black text-white">
                                    {sale.receiptNo}
                                  </p>
                                  <p className="mt-1 text-xs font-semibold text-slate-500">
                                    {formatReceiptDate(sale.createdAt)}
                                  </p>
                                </div>
                                <span
                                  className={`rounded-full px-2 py-1 text-[10px] font-black ${
                                    sale.status === "VOIDED"
                                      ? "bg-rose-300/15 text-rose-200"
                                      : "bg-slate-950/40 text-cyan-200"
                                  }`}
                                >
                                  {sale.status === "VOIDED"
                                    ? "Цуцлагдсан"
                                    : paymentMethodLabel(sale.paymentMethod)}
                                </span>
                              </div>
                              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                                <span className="text-slate-400">
                                  {sale.registerName || "POS касс"} ·{" "}
                                  {sale.cashierName}
                                </span>
                                <span className="text-white">
                                  {formatMoney(sale.grandTotal)}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </section>

                <section className="rounded-2xl border border-white/10 bg-[#1b1d2b] p-4">
                  {selectedSalesHistory ? (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-black uppercase tracking-wider text-cyan-300">
                            Баримт
                          </p>
                          <h4 className="mt-1 text-xl font-black text-white">
                            {selectedSalesHistory.receiptNo}
                          </h4>
                          <p className="mt-1 text-sm font-semibold text-slate-400">
                            {formatReceiptDate(selectedSalesHistory.createdAt)}
                          </p>
                        </div>
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-black ${
                            selectedSalesHistory.status === "VOIDED"
                              ? "bg-rose-300/15 text-rose-200"
                              : "bg-slate-950/40 text-slate-300"
                          }`}
                        >
                          {paymentMethodLabel(
                            selectedSalesHistory.paymentMethod,
                          )}{" "}
                          ·{" "}
                          {selectedSalesHistory.status === "VOIDED"
                            ? "Цуцлагдсан"
                            : selectedSalesHistory.status}
                        </span>
                      </div>

                      {selectedSalesHistory.status === "VOIDED" ? (
                        <div className="rounded-xl border border-rose-300/40 bg-rose-300/10 px-4 py-3 text-sm font-bold text-rose-100">
                          Энэ баримт{" "}
                          {selectedSalesHistory.voidedAt
                            ? formatReceiptDate(selectedSalesHistory.voidedAt)
                            : ""}{" "}
                          цуцлагдсан.
                          {selectedSalesHistory.voidReason
                            ? ` Шалтгаан: ${selectedSalesHistory.voidReason}`
                            : ""}
                        </div>
                      ) : null}

                      <div className="grid gap-2 sm:grid-cols-2">
                        {[
                          ["Салбар", selectedSalesHistory.branchName],
                          [
                            "Касс",
                            selectedSalesHistory.registerName || "POS касс",
                          ],
                          ["Кассчин", selectedSalesHistory.cashierName],
                          [
                            "Төлбөр",
                            paymentMethodLabel(
                              selectedSalesHistory.paymentMethod,
                            ),
                          ],
                        ].map(([label, value]) => (
                          <div
                            key={String(label)}
                            className="rounded-xl border border-white/10 bg-[#242735] px-4 py-3"
                          >
                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                              {label}
                            </p>
                            <p className="mt-1 text-sm font-black text-white">
                              {value}
                            </p>
                          </div>
                        ))}
                      </div>

                      <div className="rounded-xl border border-white/10 bg-[#242735] p-4">
                        <p className="text-sm font-black text-white">
                          Бараанууд
                        </p>
                        <div className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
                          {selectedSalesHistory.lines.map((line) => (
                            <div
                              key={`${selectedSalesHistory.id}:${line.productId}:${line.productName}`}
                              className="flex items-start justify-between gap-3 rounded-lg bg-slate-950/30 px-3 py-2"
                            >
                              <div>
                                <p className="text-sm font-black text-white">
                                  {line.productName}
                                </p>
                                <p className="mt-0.5 text-xs font-semibold text-slate-500">
                                  {line.productSku || line.productId} ·{" "}
                                  {line.qty} × {formatMoney(line.unitPrice)}
                                </p>
                              </div>
                              <span className="shrink-0 text-sm font-black text-white">
                                {formatMoney(line.lineTotal)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="rounded-xl border border-white/10 bg-[#242735] p-4">
                        <div className="space-y-2 text-sm">
                          {[
                            ["Дэд дүн", selectedSalesHistory.subtotal],
                            ["Хөнгөлөлт", -selectedSalesHistory.discountTotal],
                            ["НӨАТ", selectedSalesHistory.taxTotal],
                            ["Нийт", selectedSalesHistory.grandTotal],
                          ].map(([label, value]) => (
                            <div
                              key={String(label)}
                              className="flex items-center justify-between gap-3"
                            >
                              <span
                                className={`font-bold ${
                                  label === "Нийт"
                                    ? "text-white"
                                    : "text-slate-400"
                                }`}
                              >
                                {label}
                              </span>
                              <span
                                className={`font-black ${
                                  label === "Нийт"
                                    ? "text-xl text-emerald-300"
                                    : "text-white"
                                }`}
                              >
                                {formatMoney(Number(value) || 0)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            previewSalesHistoryReceipt(selectedSalesHistory)
                          }
                          className="flex h-11 items-center gap-2 rounded-lg border border-white/10 px-4 text-sm font-black text-slate-100 hover:border-cyan-300 hover:text-cyan-200"
                        >
                          <ReceiptText className="h-4 w-4" />
                          Баримт харах
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            reprintSalesHistoryReceipt(selectedSalesHistory)
                          }
                          className="flex h-11 items-center gap-2 rounded-lg bg-cyan-300 px-4 text-sm font-black text-slate-950 hover:bg-cyan-200"
                        >
                          <Printer className="h-4 w-4" />
                          Дахин хэвлэх
                        </button>
                        <TestReceiptPrintButton
                          receipt={mapSalesHistoryToReceipt(
                            selectedSalesHistory,
                          )}
                          organizationName={
                            user.organizationName || "MGL Store Restaurant"
                          }
                          registerName={
                            selectedSalesHistory.registerName ||
                            "Restaurant POS"
                          }
                        />
                        {selectedSalesHistory.status !== "VOIDED" ? (
                          <button
                            type="button"
                            onClick={() =>
                              void handleVoidSalesHistoryReceipt(
                                selectedSalesHistory,
                              )
                            }
                            disabled={voidingSaleId === selectedSalesHistory.id}
                            className="flex h-11 items-center gap-2 rounded-lg border border-rose-300/40 px-4 text-sm font-black text-rose-100 hover:bg-rose-300 hover:text-slate-950 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {voidingSaleId === selectedSalesHistory.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <RotateCcw className="h-4 w-4" />
                            )}
                            Баримт цуцлах
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <div className="flex h-72 items-center justify-center text-sm font-bold text-slate-500">
                      Сонгосон баримт алга байна.
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {showCloseShift && shift ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#242735] shadow-2xl">
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-white/10 px-6 py-4">
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-rose-300">
                  POS ээлж
                </p>
                <h3 className="mt-1 text-2xl font-black text-white">
                  Ээлж хаах
                </h3>
                <p className="mt-2 text-sm font-semibold text-slate-400">
                  {selectedRegister?.branch.name ||
                    shift.branchName ||
                    "Салбар"}{" "}
                  ·{" "}
                  {selectedRegister?.label ||
                    selectedRegister?.name ||
                    shift.registerName ||
                    "POS касс"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void refreshCashDrawerSummary()}
                  disabled={drawerLoading}
                  className="flex h-9 items-center gap-2 rounded-lg border border-white/10 px-3 text-xs font-black text-slate-200 hover:border-sky-300 hover:text-sky-200 disabled:opacity-60"
                >
                  {drawerLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  Шинэчлэх
                </button>
                <button
                  type="button"
                  onClick={() => setShowCloseShift(false)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-slate-400 hover:text-white"
                  aria-label="Хаах"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {openTicketCount > 0 ? (
                <div className="rounded-xl border border-amber-300/40 bg-amber-300/10 px-4 py-3 text-sm font-bold text-amber-100">
                  {openTicketCount} төлбөр дуусаагүй захиалга байна. Ээлж
                  хаахаас өмнө төлбөрийг дуусгана уу.
                </div>
              ) : null}

              {setupError || drawerError ? (
                <div className="rounded-xl border border-rose-300/40 bg-rose-300/10 px-4 py-3 text-sm font-bold text-rose-100">
                  {setupError || drawerError}
                </div>
              ) : null}

              <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
                {[
                  [
                    "Эхлэх мөнгө",
                    drawerSummary?.openingCash ?? shift.openingCash,
                  ],
                  ["Бэлэн борлуулалт", drawerSummary?.cashSales ?? 0],
                  ["Орлого", drawerSummary?.paidIn ?? 0],
                  ["Зарлага", drawerSummary?.paidOut ?? 0],
                  ["Тооцоолсон", expectedCashPreview],
                  ["Зөрүү", closingDifferencePreview],
                ].map(([label, value]) => {
                  const isDifference = label === "Зөрүү";
                  const numericValue = Number(value) || 0;
                  return (
                    <div
                      key={String(label)}
                      className="rounded-xl border border-white/10 bg-[#1b1d2b] px-4 py-3"
                    >
                      <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                        {label}
                      </p>
                      <p
                        className={`mt-1 text-lg font-black tabular-nums ${
                          isDifference && numericValue !== 0
                            ? "text-rose-300"
                            : "text-white"
                        }`}
                      >
                        {formatMoney(numericValue)}
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
                <section className="rounded-2xl border border-white/10 bg-[#1b1d2b] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-black text-white">
                        Задгай мөнгө тоолох
                      </p>
                      <p className="mt-1 text-xs font-semibold text-slate-500">
                        Дэвсгэрт бүрийн ширхэгийг оруулахад тоолсон дүн
                        автоматаар бодогдоно.
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-bold text-slate-500">
                        Тоолсон бэлэн
                      </p>
                      <p className="text-xl font-black text-emerald-300">
                        {formatMoney(countedCashTotal)}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
                    {CASH_DENOMINATIONS.map((denomination) => (
                      <label
                        key={denomination}
                        className="rounded-xl border border-white/10 bg-[#242735] px-3 py-2"
                      >
                        <span className="block text-[11px] font-black text-slate-400">
                          {formatMoney(denomination)}
                        </span>
                        <input
                          type="number"
                          min="0"
                          value={cashCounts[denomination] ?? ""}
                          onChange={(event) =>
                            setCashCounts((current) => ({
                              ...current,
                              [denomination]: Math.max(
                                0,
                                Math.floor(Number(event.target.value) || 0),
                              ),
                            }))
                          }
                          placeholder="0"
                          className="mt-2 h-9 w-full rounded-lg border border-white/10 bg-slate-950/30 px-3 text-sm font-black tabular-nums text-white outline-none focus:border-emerald-300"
                        />
                      </label>
                    ))}
                  </div>

                  {hasCountedCash ? (
                    <button
                      type="button"
                      onClick={() => setCashCounts({})}
                      className="mt-3 text-xs font-black text-slate-400 underline-offset-4 hover:text-white hover:underline"
                    >
                      Тоололт цэвэрлэх
                    </button>
                  ) : null}
                </section>

                <section className="rounded-2xl border border-white/10 bg-[#1b1d2b] p-4">
                  <label className="block">
                    <span className="text-sm font-bold text-slate-300">
                      Хаалтын бэлэн мөнгө
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="100"
                      value={
                        hasCountedCash ? String(countedCashTotal) : closingCash
                      }
                      onChange={(event) => setClosingCash(event.target.value)}
                      disabled={hasCountedCash}
                      className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-[#242735] px-4 text-lg font-black tabular-nums text-white outline-none focus:border-rose-300 disabled:cursor-not-allowed disabled:opacity-70"
                    />
                    <span className="mt-2 block text-xs font-semibold text-slate-500">
                      Дэвсгэртээр тоолсон бол энэ дүн автоматаар бөглөгдөнө.
                    </span>
                  </label>

                  <div className="mt-4 rounded-xl border border-white/10 bg-slate-950/20 p-3">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-bold text-slate-400">
                        Тооцоолсон
                      </span>
                      <span className="font-black text-white">
                        {formatMoney(expectedCashPreview)}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-sm">
                      <span className="font-bold text-slate-400">Тоолсон</span>
                      <span className="font-black text-white">
                        {formatMoney(closingCashPreview)}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between border-t border-white/10 pt-2 text-sm">
                      <span className="font-black text-slate-300">Зөрүү</span>
                      <span
                        className={`font-black ${
                          closingDifferencePreview !== 0
                            ? "text-rose-300"
                            : "text-emerald-300"
                        }`}
                      >
                        {formatMoney(closingDifferencePreview)}
                      </span>
                    </div>
                  </div>

                  <label className="mt-4 block">
                    <span className="text-sm font-bold text-slate-300">
                      Тэмдэглэл
                    </span>
                    <textarea
                      value={shiftNote}
                      onChange={(event) =>
                        setShiftNote(event.target.value.slice(0, 500))
                      }
                      rows={4}
                      placeholder="Зөрүү, тайлбар байвал бичнэ..."
                      className="mt-2 w-full resize-none rounded-lg border border-white/10 bg-[#242735] px-4 py-3 text-sm font-semibold text-white outline-none focus:border-rose-300"
                    />
                  </label>
                </section>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 px-6 py-4">
              <p className="text-xs font-semibold text-slate-500">
                Хаах үед тооцоог дахин шинэчилж, баталгаажуулсны дараа ээлж
                хаагдана.
              </p>
              <button
                type="button"
                onClick={() => void handleCloseShift()}
                disabled={
                  shiftSubmitting || drawerLoading || openTicketCount > 0
                }
                className="flex h-12 min-w-40 items-center justify-center gap-2 rounded-lg bg-rose-300 px-5 font-black text-slate-950 hover:bg-rose-200 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {shiftSubmitting || drawerLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                Ээлж хаах
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {lastReceipt && receiptPreviewOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white p-6 text-slate-950 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <ReceiptText className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-emerald-700">
                    Амжилттай
                  </p>
                  <h3 className="text-xl font-black">Борлуулалтын баримт</h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReceiptPreviewOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-slate-950"
                aria-label="Хаах"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 rounded-xl bg-slate-50 p-4">
              {lastReceiptContext ? (
                <div className="mb-2 flex justify-between gap-4 text-sm">
                  <span className="font-semibold text-slate-500">
                    Захиалга №
                  </span>
                  <span className="font-black">
                    {formatRestaurantOrderNumber(
                      lastReceiptContext.ticketNo,
                      lastReceipt.id,
                    )}
                  </span>
                </div>
              ) : null}
              <div className="flex justify-between gap-4 text-sm">
                <span className="font-semibold text-slate-500">Баримт</span>
                <span className="font-black">{lastReceipt.receiptNo}</span>
              </div>
              <div className="mt-2 flex justify-between gap-4 text-sm">
                <span className="font-semibold text-slate-500">Салбар</span>
                <span className="font-bold">{lastReceipt.branchName}</span>
              </div>
              <div className="mt-2 flex justify-between gap-4 text-sm">
                <span className="font-semibold text-slate-500">Төлбөр</span>
                <span className="font-bold">
                  {paymentMethodLabel(lastReceipt.paymentMethod)}
                </span>
              </div>
              {selectedRegister?.ebarimtEnabled ? (
                <div className="mt-2 flex justify-between gap-4 text-sm">
                  <span className="font-semibold text-slate-500">Ebarimt</span>
                  <span
                    className={`text-right font-bold ${
                      lastReceipt.ebarimt?.status === "SUCCESS"
                        ? "text-emerald-700"
                        : "text-rose-600"
                    }`}
                  >
                    {lastReceipt.ebarimt?.status === "SUCCESS"
                      ? "Амжилттай"
                      : lastReceipt.ebarimt?.error || "Үүсээгүй"}
                  </span>
                </div>
              ) : null}
            </div>

            <div className="mt-4 max-h-52 space-y-2 overflow-y-auto">
              {lastReceipt.lines.map((line) => (
                <div
                  key={`${lastReceipt.id}-${line.productId}`}
                  className="flex items-start justify-between gap-4 border-b border-slate-100 pb-2 text-sm"
                >
                  <div>
                    <p className="font-bold">{line.name}</p>
                    <p className="text-xs font-semibold text-slate-500">
                      {line.qty} × {formatMoney(line.unitPrice)}
                    </p>
                  </div>
                  <span className="font-black">
                    {formatMoney(line.lineTotal)}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-5 flex items-center justify-between border-t-2 border-slate-950 pt-4">
              <span className="text-sm font-black uppercase">Нийт</span>
              <span className="text-2xl font-black">
                {formatMoney(lastReceipt.grandTotal)}
              </span>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => printReceipt(lastReceipt)}
                className="flex h-12 items-center justify-center gap-2 rounded-lg border border-slate-300 font-black text-slate-800 hover:bg-slate-100"
              >
                <Printer className="h-4 w-4" />
                Дахин хэвлэх
              </button>
              <button
                type="button"
                onClick={() => setReceiptPreviewOpen(false)}
                className="h-12 rounded-lg bg-slate-950 font-black text-white hover:bg-slate-800"
              >
                Дуусгах
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {lastReceipt?.ebarimt?.status === "SUCCESS" &&
      lastReceipt.ebarimt.qrData ? (
        <div
          ref={ebarimtQrRef}
          aria-hidden="true"
          className="pointer-events-none fixed -left-[10000px] top-0 h-px w-px overflow-hidden"
        >
          <QrGenerator
            value={lastReceipt.ebarimt.qrData}
            size={220}
            level="M"
            fgColor="#000000"
          />
        </div>
      ) : null}
    </section>
  );
}

function DishVisual({
  tone,
  size,
  imageUrl,
  className = "",
}: {
  tone: DishTone;
  size: "sm" | "md" | "lg";
  imageUrl?: string;
  className?: string;
}) {
  const sizeClass =
    size === "lg" ? "h-24 w-24" : size === "md" ? "h-16 w-16" : "h-11 w-11";
  const innerClass =
    size === "lg" ? "inset-2.5" : size === "md" ? "inset-1.5" : "inset-1.5";

  return (
    <span
      className={`relative block shrink-0 rounded-full bg-slate-200 p-1 shadow-xl shadow-black/20 ${sizeClass} ${className}`}
      aria-hidden="true"
    >
      {imageUrl ? (
        <ProductImage
          src={imageUrl}
          alt=""
          className="absolute inset-1 h-[calc(100%-0.5rem)] w-[calc(100%-0.5rem)] rounded-full object-cover"
        />
      ) : (
        <>
          <span
            className={`absolute ${innerClass} rounded-full bg-gradient-to-br ${dishToneStyles[tone]}`}
          />
          <span className="absolute inset-[24%] rounded-full bg-white/30 blur-[1px]" />
          <span className="absolute left-[22%] top-[30%] h-[12%] w-[24%] rounded-full bg-white/80" />
          <span className="absolute bottom-[22%] right-[24%] h-[16%] w-[28%] rounded-full bg-emerald-400/80" />
        </>
      )}
    </span>
  );
}

function TotalLine({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2 text-xs">
      <span
        className={
          strong ? "font-bold text-slate-100" : "font-semibold text-slate-400"
        }
      >
        {label}
      </span>
      <span
        className={
          strong
            ? "text-sm font-bold tabular-nums text-sky-300"
            : "font-bold tabular-nums text-slate-100"
        }
      >
        {value}
      </span>
    </div>
  );
}
