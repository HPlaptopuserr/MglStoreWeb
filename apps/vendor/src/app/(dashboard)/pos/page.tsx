"use client";
import { ClubMembershipPanel, EmployeePricePanel } from "@mgl/ui";
import { hasEmployeePricing, isMglClubPosMembership, RETAIL_EMPLOYEE_SALE_PREFIX } from "@mgl/types";
import { archivePaidCardCheckout, canArchivePaidCardCheckout, canArchivePendingCardCheckout } from "@/features/pos/utils/paid-card-checkout-archive";

import { resolveMissingQrCancellationTarget } from "@/features/pos/utils/missing-qr-cancellation";
import { issueClaimedQrFiscalReceipt } from "@/features/pos/utils/qr-fiscal-recovery";
import { usePendingQrFiscalReceipts } from "@/features/pos/hooks/usePendingQrFiscalReceipts";
import { isCurrentPaymentCheckout, verifiedQPayObservation, verifiedQPayCancellation, canReleaseReviewedUnpaidQr, canDeferPendingQrCheckout, type PaymentCheckoutScope } from "@/features/pos/utils/payment-checkout-scope";
import { CUSTOMER_DISPLAY_REQUEST, createCustomerDisplayChannel, publishCustomerDisplayPayload, readDisplayStorage, sendCustomerDisplayPayload } from "@/features/pos/utils/customer-display-sync";

import type { PosCreditListLine, PosCreditListItem, PosCreditRepaymentSelection } from "@/features/pos/types/credit-repayment";
import { CreditLineAmount } from "@/features/pos/components/CreditLineAmount";
import { CreditBorrowerConnection } from "@/features/pos/components/CreditBorrowerConnection";
import { applyConfirmedCreditBorrowerLink, creditBorrowerGroupKey } from "@/features/pos/utils/credit-borrower-group";
import { creditRepaymentReceiptLines } from "@/features/pos/utils/credit-repayment-amount";
import { LegacyCreditBorrowerLinkDialog, type LegacyCreditBorrowerLinkDialogProps } from "@/features/pos/components/LegacyCreditBorrowerLinkDialog";
import { CreditPaymentHistoryDialog } from "@/features/pos/components/CreditPaymentHistoryDialog";
import { creditPaymentHistoryReceipt } from "@/features/pos/utils/credit-payment-history-receipt";
import { CreditRepaymentAmountDialog } from "@/features/pos/components/CreditRepaymentAmountDialog";

import { runAndroidPgwCommand } from "@/features/pos/api/android-pgw";
import { cancelPendingClientBridgePayment, waitForClientBridgePayment } from "@/features/pos/utils/wait-for-client-bridge-payment";
import { shiftSettlementTerminal, usesPairedAndroidPgwCommands } from "@/features/pos/utils/card-terminal-operations";
import { readPosFiscalTaxTotals } from "@mgl/types";
import { PosApiError, posRequest } from "@/features/pos/api/_pos-client";
import { archiveMissingCardCheckout, canArchiveMissingCardCheckout, readMissingCardArchiveNotice, type MissingCardArchiveNotice } from "@/features/pos/utils/missing-card-checkout";
import { cardPaymentFailureMessage, cardPaymentOutcome, cardRequestFailureIsDefinitive } from "@/features/pos/utils/card-payment-outcome";
import { effectiveCardProvider } from "@/features/pos/utils/card-register-provider";
import { isDefinitiveQPayCreationFailure, planQPayServerRecovery, qpayCheckoutFingerprint, saveQPayCheckoutAnchor, loadQPayCheckoutAnchor, clearQPayCheckoutAnchor, type QPayCheckoutScope } from "@/features/pos/utils/qpay-server-recovery";
import { paymentRequestId } from "@/features/pos/utils/payment-request-id";
import { assertBrowserPaymentOnline, PAYMENT_OFFLINE_MESSAGE } from "@/features/pos/api/payment-capabilities";
import { preflightCardPayment, clientBridgeFailureResult } from "@/features/pos/api/card-terminal";
import type { PaymentFeedback } from "@/features/pos/types/payment-status.types";
import type { CardAttempt, VerifiedCardRecovery } from "@mgl/types";
import type { CustomerDisplayPayload, CustomerDisplaySuccessDetails } from "@/features/pos/types/customer-display.types";
import type { PosProduct } from "@/features/pos/types/pos.types";
import { RestockProductDialog } from "@/features/pos/components/RestockProductDialog";
import { printReceipt as printSaleReceipt } from "@/features/pos/utils/print-receipt";
import { EbarimtVatRecoveryNotice } from "@/features/pos/components/EbarimtVatRecoveryNotice";
import { ReceiptPrintNotice } from "@/features/pos/components/ReceiptPrintNotice";
import { reconcilePaymentEntry } from "@/features/pos/utils/reconcile-payment-entry";
import { isQPayCancellationConfirmed, type QPayCancellationProof, canClearCheckoutAfterCancelFailure } from "@/features/pos/utils/qpay-cancel-policy";
import { hasProtectedCheckoutPayment, hasUnresolvedCardPayment } from "@/features/pos/utils/checkout-cart-guard";
import { deferPendingQPayCheckout, archiveExpiredQPayCheckout, getQPayCheckoutRecovery, cancelQPayInvoice } from "@/features/pos/api/qpay";

import { normalizeCashPayment, summarizeCashPayments, type CashPaymentDetails } from "@mgl/types";
import { VendorNavigationActions } from "@/features/session/VendorNavigationActions";
import { assertRetailCheckoutContext } from "@/features/pos/utils/retail-register-policy";
import { getCreditList } from "@/features/pos/api/get-credit-list";
import { fetchOrgRegisters } from "@/features/pos/api/register";
import { EbarimtAttachmentRecoveryNotice } from "@/features/pos/components/EbarimtAttachmentRecoveryNotice";
import { ebarimtLoyaltyPaymentBlocker } from "@/features/pos/utils/ebarimt-loyalty-policy";
import { issueRecoverableEbarimt, acknowledgeEbarimtAttachment, retryEbarimtAttachments, hasPendingEbarimtIssue, hasDurableEbarimtPayload } from "@/features/pos/utils/ebarimt-attachment-recovery";
import { receiptAction } from "@/features/pos/utils/receipt-flow";
import { ReceiptBuyerChoice } from "@/features/pos/components/ReceiptBuyerChoice";
import { checkoutFinalizationBlocker } from "@/features/pos/utils/checkout-finalization";
import { canAutoCompletePayment, canResumePaidCheckout, canFinalizeQrWithoutBrowser } from "@/features/pos/utils/auto-complete-payment";
import { useEventCallback } from "@/features/pos/hooks/useEventCallback";
import { canSwitchAfterQrCancellation } from "@/features/pos/utils/payment-method-switch";
import { usePaymentMethodSwitch } from "@/features/pos/hooks/usePaymentMethodSwitch";
import { MINU_CARD_WAIT_MS, waitForMinuCardPayment, withCardPaymentDeadline } from "@mgl/types";
import { CardPaymentCountdown } from "@mgl/ui";
import { expireCardCheckout } from "@/features/pos/api/card-payment-recovery";
import { detachReviewedQPayCheckout } from "@/features/pos/utils/qpay-checkout-recovery";
import { usePendingCardPayments } from "@/features/pos/hooks/usePendingCardPayments";
import dynamic from "next/dynamic";
import type { PosCheckoutProps } from "@/features/pos/components/PosCheckoutView";

function CheckoutLoading() {
  return <div role="status" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 backdrop-blur-sm"><p className="rounded-xl bg-white px-6 py-4 text-sm font-semibold text-slate-700 shadow-xl">Төлбөрийн цонх ачаалж байна…</p></div>;
}
const PosCheckoutView = dynamic<PosCheckoutProps>(() => import("@/features/pos/components/PosCheckoutView").then((module) => module.PosCheckoutView), { ssr: false, loading: CheckoutLoading });
import { paymentMethodForKey } from "@/features/pos/constants/payment-methods";
import registerLayout from "@/features/pos/components/PosRegisterLayout.module.css";
import { PosProductList } from "@/features/pos/components/PosProductList";
import { CurrentShiftHistory } from "@/features/pos/components/CurrentShiftHistory";
import { PosDialog } from "@/features/pos/components/PosDialog";
import { PosSettingsMenu } from "@/features/pos/components/PosSettingsMenu";
import { CustomerDisplayDialog } from "@/features/pos/components/CustomerDisplayDialog";
import { ShiftOpeningForm } from "@/features/pos/components/ShiftOpeningForm";
const CardPaymentRecoveryDialog = dynamic(() => import("@/features/pos/components/CardPaymentRecoveryDialog").then((module) => module.CardPaymentRecoveryDialog), { ssr: false, loading: CheckoutLoading });
import { PosSettingsDialog } from "@/features/pos/components/PosSettingsDialog";
import { CashBalanceBadge } from "@/features/pos/components/CashBalanceBadge";
import { CashDrawerPanel } from "@/features/pos/components/CashDrawerPanel";
import { ShiftHistoryPanel } from "@/features/pos/components/ShiftHistoryPanel";
import { formatMoney, formatDateTime } from "@/features/pos/utils/pos-display-format";
import { SHIFT_HISTORY_RANGE_OPTIONS, type ShiftHistoryRangeId } from "@/features/pos/constants/shift-history-ranges";
import { CashChangeNotice } from "@/features/pos/components/CashChangeNotice";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { QRCodeSVG } from "qrcode.react";
function MobileBlock() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-6 text-center md:hidden">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-slate-100">
        <Monitor className="h-8 w-8 text-slate-400" />
      </div>
      <h2 className="text-lg font-bold text-slate-800">POS касс утсан дээр ажиллахгүй</h2>
      <p className="text-sm text-slate-500 max-w-xs">
        POS систем нь зөвхөн компьютер болон таблет дээр ажилладаг. Томоохон дэлгэц ашиглана уу.
      </p>
    </div>
  );
}

import {
  Barcode,
  Search,
  ScanLine,
  ScanBarcode,
  AlertTriangle,
  CheckCircle2,
  Filter,
  HandCoins,
  Loader2,
  Monitor,
  Info,
  MinusCircle,
  PlusCircle,
  Printer,
  RefreshCw,
  Settings,
  X,
} from "lucide-react";
import {
  PosCartPanel,
  PosPaymentPanel,
  type CheckoutPaymentEntry,
  type CheckoutLoyaltyState,
  type CheckoutLoyaltyRedeemSession,
  usePosCart,
  useCreateSale,
  useOwnProducts,
  usePosProducts,
  useCurrentShift,
  useUnknownBarcodeRegistration,
  UnknownBarcodeDialog,
  type CartLine,
  type CartTotals,
  type PaymentMethod,
  type PosCreditBorrower,
  type PosReceipt,
  type SaleCreditPaymentMeta,
  type SalePaymentLine,
  createCardAttempt,
  chargeClientBridge,
  submitClientBridgeResult,
  getCardAttemptStatus,
  cancelPushEcr,
  createQPayInvoice,
  getQPayInvoiceStatus,
  createLoyaltyRedeemSession,
  getLoyaltyRedeemSessionStatus,
  fetchRegisterConfig,
  getPosRegisterIdKey,
  POS_REGISTER_ID_KEY,
  createCashDrawerEvent,
  getCashDrawerSummary,
  getReceipts,
  getShiftHistory,
  getLocalEbarimtInfo,
  issueLocalEbarimtReceipt,
  attachEbarimtReceipt,
  sendLocalEbarimtData,
  lookupEbarimtTin,
  EbarimtTinLookupUnavailableError,
  type AttachEbarimtPayload,
  type EbarimtBuyer,
  type RegisterConfig,
  type CashDenominationCount,
  type CashDrawerEventType,
  type CashDrawerSummary,
  type PosShiftHistoryItem,
  CUSTOMER_DISPLAY_THEME_STORAGE_KEY,
  type CustomerDisplayThemeId,
  isCustomerDisplayThemeId,
} from "@/features/pos";
import {
  acknowledgeUnstartedQPayRecovery,
  acknowledgeCancelledQPayRecovery,
  clearQPayCheckoutRecovery,
  claimQPayCheckoutRecovery,
  hasCheckoutPaymentEvidence,
  loadQPayCheckoutRecovery,
  saveQPayCheckoutRecovery,
} from "@/features/pos/utils/qpay-checkout-recovery";
import { printThermalDocument } from "@/features/pos/utils/print-thermal-document";
import { API, authFetch } from "@/lib/api";
import { RegisterShiftConflict } from "@/features/pos/components/RegisterShiftConflict";
import {
  isFeatureEnabled,
  MULTI_PRICE_SALES_FEATURE_KEY,
  POS_FEATURE_KEY,
} from "@/lib/vendor-features";
import { useLockBodyScroll } from "@/hooks/use-lock-body-scroll";
import { createPosProductSearchScorer, formatPosQuantity } from "@mgl/types";

type PosView = "register" | "checkout";

type QPayModalPayload = {
  open: boolean;
  invoiceId: string;
  amount: number;
  qrText: string;
  qrImage: string;
  expiresAt: string;
};





type PendingEbarimtSale = {
  receipt: PosReceipt;
  paymentBreakdown: SalePaymentLine[];
  loyaltyMessage: string;
  isCreditSale: boolean;
};

type CardPaymentRun = {
  attemptId?: string;
  pendingId: string;
  terminalId?: string;
  provider?: string | null;
  abortController: AbortController;
  cancelled: boolean;
  authorizationStarted: boolean;
};

type PosListMode = "products" | "credits";

type CreditRepaymentEbarimtReceiptOptions = {
  credit: PosCreditRepaymentSelection;
  payment: SalePaymentLine;
  branchName: string;
  cashierName: string;
};

type PosCreditCustomerGroup = {
  key: string;
  borrowerName: string;
  borrowerPhone: string | null;
  borrowerUserId: string | null;
  employeeName: string | null;
  creditCount: number;
  principalAmount: number;
  totalInterest: number;
  totalDue: number;
  rows: Array<{ credit: PosCreditListItem; line: PosCreditListLine }>;
  creditIds: Set<string>;
};

const initialLoyaltyState: CheckoutLoyaltyState = {
  mode: "NONE",
  phone: "",
  lookupLoading: false,
  lookupError: "",
  found: false,
  customerName: null,
  balance: 0,
  earnRate: 0.01,
  membershipBadge: "NONE",
  redeemPoints: 0,
};

function mapEbarimtPayload(payload: AttachEbarimtPayload): NonNullable<PosReceipt["ebarimt"]> {
  return {
    status: payload.status,
    ...(payload.status === "SUCCESS" ? readPosFiscalTaxTotals(payload.payload) : {}),
    billId: payload.billId ?? null,
    receiptId: payload.receiptId ?? null,
    qrData: payload.qrData ?? null,
    lottery: payload.lottery ?? null,
    date: payload.date ?? null,
    error: payload.error ?? null,
    syncedAt: new Date().toISOString(),
    receiptType: payload.receiptType ?? null,
    customerName: payload.customerName ?? null,
    customerTin: payload.customerTin ?? null,
    customerRegNo: payload.customerRegNo ?? null,
  };
}

const QR_WAIT_TIMEOUT_MESSAGE = "15 секундэд хариу ирсэнгүй. Сервер төлбөрийг үргэлжлүүлэн шалгаж байна. Дахин төлбөр бүү үүсгэ.";
const SCAN_GAP_MS = 1_000;
const EBARIMT_ENABLED = process.env.NEXT_PUBLIC_EBARIMT_ENABLED === "true";
const LONG_RUNNING_CARD_PROVIDERS = new Set(["PUSH_ECR", "MINU_AGENT", "ANDROID_PGW"]);
const terminalNeedsWaitingOverlay = (provider?: string | null) =>
  Boolean(provider && LONG_RUNNING_CARD_PROVIDERS.has(provider));
const getEffectiveCardProvider = effectiveCardProvider;
const roundMoney = (value: number) => Math.round((Number(value) || 0) * 100) / 100;

function buildCreditRepaymentCartLines(credit: PosCreditRepaymentSelection): CartLine[] {
  const amount = credit.repaymentAmount ?? credit.totalDue;
  return creditRepaymentReceiptLines(credit, amount).map(({ line, amount: lineDue }) => {

    return {
      productId: `credit:${credit.id}:${line.id}`,
      name: `${line.productName} (${formatPosQuantity(line.qty, line.measureUnit)}) - ${credit.employeeName || credit.borrowerName}`,
      imageUrl: null,
      qty: 1,
      stockQty: 1,
      unitPrice: lineDue,
      priceType: "UNIT",
      baseUnitPrice: lineDue,
      taxRate: 0,
      discountAmount: 0,
    };
  });
}

function buildBulkCreditRepaymentSelection(group: PosCreditCustomerGroup): PosCreditRepaymentSelection | null {
  const seenCreditIds = new Set<string>();
  const credits = group.rows
    .map(({ credit }) => credit)
    .filter((credit) => {
      if (seenCreditIds.has(credit.id)) return false;
      seenCreditIds.add(credit.id);
      return true;
    });

  if (credits.length < 2) return null;

  const baseCredit = credits[0]!;
  const principalAmount = roundMoney(credits.reduce((sum, credit) => sum + credit.principalAmount, 0));
  const totalInterest = roundMoney(credits.reduce((sum, credit) => sum + credit.totalInterest, 0));
  const totalDue = roundMoney(credits.reduce((sum, credit) => sum + credit.totalDue, 0));
  const termMonths = Math.max(...credits.map((credit) => credit.termMonths || 0));
  const dueDate =
    credits
      .map((credit) => credit.dueDate)
      .filter((value): value is string => Boolean(value))
      .sort((left, right) => new Date(left).getTime() - new Date(right).getTime())[0] || null;
  const createdAt =
    credits
      .map((credit) => credit.createdAt)
      .filter(Boolean)
      .sort((left, right) => new Date(left).getTime() - new Date(right).getTime())[0] ||
    baseCredit.createdAt;

  return {
    ...baseCredit,
    id: `bulk:${group.key}`,
    saleId: `bulk:${group.key}`,
    receiptNo: `Нийт ${credits.length} зээл`,
    status: "OPEN",
    principalAmount,
    totalInterest,
    totalDue,
    termMonths,
    dueDate,
    paidAt: null,
    paidAmount: null,
    paymentMethod: null,
    paymentNote: null,
    createdAt,
    lines: credits.flatMap((credit) =>
      credit.lines.map((line) => ({
        ...line,
        id: `${credit.id}:${line.id}`,
      })),
    ),
    isBulk: true,
    creditIds: credits.map((credit) => credit.id),
    credits,
  };
}

function buildCreditRepaymentEbarimtReceipt({
  credit,
  payment,
  branchName,
  cashierName,
}: CreditRepaymentEbarimtReceiptOptions): PosReceipt {
  const amount = credit.repaymentAmount ?? credit.totalDue;
  const lines = creditRepaymentReceiptLines(credit, amount).map(({ line, amount: lineTotal }) => {

    return {
      productId: line.productId,
      name: line.productName,
      qty: line.qty,
      unitPrice: roundMoney(lineTotal / Math.max(0.001, line.qty)),
      taxAmount: 0,
      measureUnit: line.measureUnit || undefined,
      lineTotal,
    };
  });

  const createdAt = new Date().toISOString();

  return {
    id: credit.isBulk
      ? `credit-bulk:${credit.creditIds?.join(",") || credit.id}:${createdAt}`
      : credit.saleId,
    receiptNo: credit.receiptNo,
    branchName,
    cashierName,
    paymentMethod: payment.method,
    status: "PAID",
    ebarimt: null,
    paymentBreakdown: [
      {
        method: payment.method,
        amount: roundMoney(payment.amount),
        attemptId: payment.attemptId,
        transactionId: payment.transactionId,
        invoiceId: payment.invoiceId,
      },
    ],
    credit,
    createdAt,
    lines,
    subTotal: roundMoney(amount),
    taxTotal: 0,
    discountTotal: 0,
    grandTotal: roundMoney(amount),
    loyalty: null,
  };
}

const CASH_DENOMINATIONS = [
  20000,
  10000,
  5000,
  1000,
  500,
  100,
  50,
  20,
  10,
] as const;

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

const buildCashCount = (counts: Record<number, number>): CashDenominationCount[] =>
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

const validateCardRegisterConfig = (register: RegisterConfig | null) => {
  if (!register) {
    throw new Error("POS register тохиргоо олдсонгүй");
  }

  const provider = getEffectiveCardProvider(register);
  if (register.cardPaymentMode === "API" && !provider) {
    throw new Error("API картын терминалын тохиргоо дутуу байна. Кассын тохиргоогоо шалгана уу.");
  }
  if (!provider) {
    return null;
  }
  if (provider === "ANDROID_PGW" && !register.terminalBridgeUrl) {
    return null;
  }
  if ((provider === "PUSH_ECR" || provider === "MINU_AGENT") && !register.cardTerminalId) {
    return null;
  }
  if (!LONG_RUNNING_CARD_PROVIDERS.has(provider) && !register.terminalBridgeUrl) {
    return null;
  }

  return provider;
};

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");

export default function PosDemoPage() {
  const [browserOffline, setBrowserOffline] = useState(false);
  useEffect(() => {
    const update = () => setBrowserOffline(navigator.onLine === false);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  const [printableReceipt, setPrintableReceipt] = useState<PosReceipt | null>(null);
  const printReceipt = (receipt: PosReceipt) => {
    setPrintableReceipt(receipt);
    try {
      printSaleReceipt(receipt);
    } catch (error: unknown) {
      console.error("Sale recorded but receipt printing failed", error);
      setScanMessage(`Борлуулалт ${receipt.receiptNo} бүртгэгдсэн. Баримт хэвлэж чадсангүй. «Баримт хэвлэх» товчоор дахин хэвлэнэ үү. Төлбөрийг дахин авахгүй.`);
    }
  };
  const router = useRouter();
  const [organizationId, setOrganizationId] = useState("");
  const [canLinkLegacyCredit, setCanLinkLegacyCredit] = useState(false);
  const [creditBorrowerLinkChoice, setCreditBorrowerLinkChoice] = useState<Omit<LegacyCreditBorrowerLinkDialogProps, "organizationId" | "onClose" | "onLinked"> | null>(null);
  const [posAccess, setPosAccess] = useState<"checking" | "enabled" | "disabled">("checking");
  const [multiPriceEnabled, setMultiPriceEnabled] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [lastScannedCode, setLastScannedCode] = useState("");
  const [scanMessage, setScanMessage] = useState("");
  const [restockProduct, setRestockProduct] = useState<PosProduct | null>(null);
  const [scanStatus, setScanStatus] = useState<"idle" | "success" | "not-found">("idle");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [splitPaymentMode, setSplitPaymentMode] = useState(false);
  const [paymentEntries, setPaymentEntries] = useState<CheckoutPaymentEntry[]>([]);
  const [paymentFeedback, setPaymentFeedback] = useState<PaymentFeedback>({});
  const clearPaymentFeedback = (method: PaymentMethod) => setPaymentFeedback(previous => previous[method] ? { ...previous, [method]: undefined } : previous);
  const cardStatusChecksRef = useRef(new Set<string>());
  const [missingCardAttemptIds, setMissingCardAttemptIds] = useState<string[]>([]);
  const [missingCardArchiveNotice, setMissingCardArchiveNotice] = useState<MissingCardArchiveNotice | null>(null);

  const [checkoutRecoveryScope, setCheckoutRecoveryScope] = useState("");
  const [listMode, setListMode] = useState<PosListMode>("products");
  const [creditSales, setCreditSales] = useState<PosCreditListItem[]>([]);
  const [creditSalesLoading, setCreditSalesLoading] = useState(false);
  const [creditSalesError, setCreditSalesError] = useState("");
  const [creditBorrowers, setCreditBorrowers] = useState<PosCreditBorrower[]>([]);
  const [selectedCreditRepayment, setSelectedCreditRepayment] =
    useState<PosCreditRepaymentSelection | null>(null);
  const [expandedCreditCustomerKey, setExpandedCreditCustomerKey] = useState<string | null>(null);
  const [creditRepaymentSubmitting, setCreditRepaymentSubmitting] = useState(false);
  const [creditRepaymentChoice, setCreditRepaymentChoice] = useState<PosCreditRepaymentSelection | null>(null);
  const creditRepaymentRequestId = useRef<string | null>(null);
  const creditRepaymentShiftId = useRef<string | null>(null);
  const [loyalty, setLoyalty] = useState<CheckoutLoyaltyState>(initialLoyaltyState);
  const [loyaltyRedeemSession, setLoyaltyRedeemSession] =
    useState<CheckoutLoyaltyRedeemSession | null>(null);
  const [loyaltyRedeemLoading, setLoyaltyRedeemLoading] = useState(false);
  const [salesHistoryOpen, setSalesHistoryOpen] = useState(false);
  const [creditPaymentHistoryOpen, setCreditPaymentHistoryOpen] = useState(false);
  const [view, setView] = useState<PosView>("register");
  const [displayOpened, setDisplayOpened] = useState(false);
  const [customerDisplayTheme, setCustomerDisplayTheme] =
    useState<CustomerDisplayThemeId>("white");
  const [qpayModal, setQpayModal] = useState<QPayModalPayload | null>(null);
  const [isCardProcessing, setIsCardProcessing] = useState(false);
  const [isCancellingCard, setIsCancellingCard] = useState(false);
  const [minuCancellationRequested, setMinuCancellationRequested] = useState(false);
  const [pgwCancellationMessage, setPgwCancellationMessage] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("Бүгд");
  const [autoCheckoutActive, setAutoCheckoutActive] = useState(false);
  const [autoFinalizing, setAutoFinalizing] = useState(false);
  const [checkingEbarimt, setCheckingEbarimt] = useState(false);
  const [successOverlay, setSuccessOverlay] = useState<{ visible: boolean; text: string }>({
    visible: false,
    text: "",
  });
  const [cashChangeReceipt, setCashChangeReceipt] = useState<PosReceipt | null>(null);
  const [customerDisplaySuccess, setCustomerDisplaySuccess] = useState<CustomerDisplaySuccessDetails | null>(null);
  const [registerConfig, setRegisterConfig] = useState<RegisterConfig | null>(null);
  const [registerConnectionError, setRegisterConnectionError] = useState("");
  const checkoutStartingRef = useRef(false);
  const [checkoutStarting, setCheckoutStarting] = useState(false);
  const [registerDiscoveryDoneFor, setRegisterDiscoveryDoneFor] = useState("");
  const effectiveEbarimtEnabled = EBARIMT_ENABLED && Boolean(registerConfig?.ebarimtEnabled);
  const unresolvedCardPayment = hasUnresolvedCardPayment(paymentEntries);
  const ebarimtStatusText = !EBARIMT_ENABLED
    ? "eBarimt систем идэвхгүй байна."
    : registerConfig?.ebarimtEnabled
      ? "eBarimt идэвхтэй. Төлбөрийн дараа QR гарна."
      : "Энэ касс дээр eBarimt унтраалттай.";
  const [showPosSettings, setShowPosSettings] = useState(false);
  const [showCardRecovery, setShowCardRecovery] = useState(false);
  const [showCustomerDisplaySettings, setShowCustomerDisplaySettings] = useState(false);
  const [showSetupPanel, setShowSetupPanel] = useState(false);
  // self-registration form
  const [setupTab, setSetupTab] = useState<"new" | "existing">("new");
  const [setupName, setSetupName] = useState("");
  const [setupBranches, setSetupBranches] = useState<{ id: string; name: string }[]>([]);
  const [setupBranchId, setSetupBranchId] = useState("");
  const [setupRegistering, setSetupRegistering] = useState(false);
  const [setupError, setSetupError] = useState("");
  const [setupExistingId, setSetupExistingId] = useState("");
  // Shift management
  const [showShiftPanel, setShowShiftPanel] = useState(false);
  const [showShiftHistoryPanel, setShowShiftHistoryPanel] = useState(false);
  const [showCashDrawerPanel, setShowCashDrawerPanel] = useState(false);
  const [openingCashInput, setOpeningCashInput] = useState("");
  const [closingCashInput, setClosingCashInput] = useState("");
  const [shiftCloseNote, setShiftCloseNote] = useState("");
  const [cashCounts, setCashCounts] = useState<Record<number, number>>({});
  const [drawerSummary, setDrawerSummary] = useState<CashDrawerSummary | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState("");
  const [drawerEventType, setDrawerEventType] = useState<CashDrawerEventType>("PAID_OUT");
  const [drawerEventAmount, setDrawerEventAmount] = useState("");
  const [drawerEventNote, setDrawerEventNote] = useState("");
  const [drawerEventSubmitting, setDrawerEventSubmitting] = useState(false);
  const drawerSubmittingRef = useRef(false);
  const drawerAttemptRef = useRef<{ signature: string; requestId: string } | null>(null);
  const [pendingEbarimtSale, setPendingEbarimtSale] = useState<PendingEbarimtSale | null>(null);
  const [companyReceipt, setCompanyReceipt] = useState(false);
  const [ebarimtBuyerMode, setEbarimtBuyerMode] = useState<"B2C" | "B2B">("B2C");
  const [ebarimtCompanyRegNo, setEbarimtCompanyRegNo] = useState("");
  const [ebarimtCompanyTin, setEbarimtCompanyTin] = useState("");
  const [ebarimtCompanyName, setEbarimtCompanyName] = useState("");
  const [ebarimtCompanyLookupLoading, setEbarimtCompanyLookupLoading] = useState(false);
  const [ebarimtCompanyLookupUnavailable, setEbarimtCompanyLookupUnavailable] = useState(false);
  const [ebarimtBuyerSubmitting, setEbarimtBuyerSubmitting] = useState(false);
  const [ebarimtBuyerError, setEbarimtBuyerError] = useState("");

  const scannerInputRef = useRef<HTMLInputElement>(null);
  const paymentSectionRef = useRef<HTMLElement>(null);
  const customerWindowRef = useRef<Window | null>(null);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const customerPayloadRef = useRef<CustomerDisplayPayload | null>(null);
  const keyBufferRef = useRef("");
  const lastKeyTsRef = useRef(0);
  const clientSaleIdRef = useRef<string | null>(null);
  const [employeePriceChecking, setEmployeePriceChecking] = useState(false);
  const qrCheckedEmptyScopeRef = useRef<string | null>(null);
  const deferringCheckoutRef = useRef(false);
  const [deferringCheckout, setDeferringCheckout] = useState(false);

  const autoFinalizingRef = useRef(false);
  const autoFinalizeRetryTimerRef = useRef<number | null>(null);
  const autoFinalizeRetryCountRef = useRef(0);
  const progressTickerRef = useRef<number | null>(null);
  const successOverlayTimerRef = useRef<number | null>(null);
  const customerDisplaySuccessTimerRef = useRef<number | null>(null);
  const cardPaymentRunRef = useRef<CardPaymentRun | null>(null);
  const [cardWaitDeadline, setCardWaitDeadline] = useState<number | null>(null);
  const restoredCardAutoFinalizeRef = useRef(false);
  const ebarimtSendDataInFlightRef = useRef(false);

  const posEnabled = posAccess === "enabled";
  const pendingQrFiscal = usePendingQrFiscalReceipts(organizationId, registerConfig, posEnabled && effectiveEbarimtEnabled);
  const registerStorageKey = getPosRegisterIdKey(organizationId);
  const registerBranchId = posEnabled ? (registerConfig?.branchId ?? "") : "";
  const posProductsState = usePosProducts(registerBranchId);
  const ownProductsState = useOwnProducts(registerBranchId || !posEnabled || registerDiscoveryDoneFor !== organizationId ? "" : organizationId);
  const productCatalog = registerBranchId ? posProductsState : ownProductsState;
  const { products, loading: catalogLoading, error, hasSnapshot, refreshing, refreshProducts } = productCatalog;
  const loading = catalogLoading || (posEnabled && !registerBranchId && registerDiscoveryDoneFor !== organizationId);
  const reloadProducts = registerBranchId ? posProductsState.reload : ownProductsState.reload;
  const recoveryScope = organizationId && registerConfig?.id ? `${organizationId}:${registerConfig.id}` : "";
  const { state, totals, addProduct, dispatch } = usePosCart(recoveryScope || undefined);
  useEffect(() => {
    if (view === "register" && !paymentEntries.length && !state.cart[0]?.employeePricing &&
        clientSaleIdRef.current?.startsWith(RETAIL_EMPLOYEE_SALE_PREFIX)) {
      clientSaleIdRef.current = null;
    }
  }, [view, paymentEntries.length, state.cart]);
  const { loading: saleLoading, submitSale, lastReceipt, error: saleError } = useCreateSale();
  const { shift, blockingShift, ready: shiftReady, error: shiftError, loading: shiftLoading, load: loadShift, open: openShift, close: closeShiftFn, closeBlocking } = useCurrentShift(registerConfig?.id);
  const qrRecoveryContextRef = useRef({ organizationId, registerId: registerConfig?.id, branchId: registerConfig?.branchId, shiftId: shift?.id, cart: state.cart });
  qrRecoveryContextRef.current = { organizationId, registerId: registerConfig?.id, branchId: registerConfig?.branchId, shiftId: shift?.id, cart: state.cart };
  const unknownBarcode = useUnknownBarcodeRegistration();
  useEffect(() => {
    if (!organizationId || !posEnabled) return;
    let stopped = false;
    let running = false;
    const retry = async () => {
      if (stopped || running) return;
      running = true;
      try { await retryEbarimtAttachments(organizationId, attachEbarimtReceipt); }
      catch (error: unknown) { console.warn("Fiscal attachment recovery unavailable", error); }
      finally { running = false; }
    };
    void retry();
    const timer = window.setInterval(() => { void retry(); }, 30_000);
    window.addEventListener("online", retry);
    return () => { stopped = true; window.clearInterval(timer); window.removeEventListener("online", retry); };
  }, [organizationId, posEnabled]);

  useEffect(() => {
    setMissingCardAttemptIds([]);
    if (!organizationId || !registerConfig?.id) { setMissingCardArchiveNotice(null); return; }
    try { setMissingCardArchiveNotice(readMissingCardArchiveNotice(organizationId, registerConfig.id)); }
    catch { setMissingCardArchiveNotice(null); }
  }, [organizationId, registerConfig?.id]);

  const shiftRegisterMismatch = Boolean(
    shift?.registerId &&
      registerConfig?.id &&
      shift.registerId !== registerConfig.id,
  );

  useEffect(() => {
    if (!recoveryScope || checkoutRecoveryScope === recoveryScope) return;

    const recovery = loadQPayCheckoutRecovery(organizationId, registerConfig?.id);
    if (!recovery && checkoutRecoveryScope && checkoutRecoveryScope !== recoveryScope) {
      setPaymentEntries([]);
      setQpayModal(null);
      setLoyalty(initialLoyaltyState);
      setLoyaltyRedeemSession(null);
      clientSaleIdRef.current = null;
    }
    if (recovery) {
      if (recovery.cart) dispatch({ type: "restore-cart", payload: recovery.cart });
      clientSaleIdRef.current = recovery.clientSaleId;
      setSelectedCreditRepayment(recovery.creditRepayment?.credit ?? null);
      creditRepaymentRequestId.current = recovery.creditRepayment?.requestId ?? null;
      creditRepaymentShiftId.current = recovery.creditRepayment?.shiftId ?? null;
      setPaymentEntries(recovery.paymentEntries);
      setQpayModal(recovery.qpayModal);
      setLoyalty(recovery.loyalty);
      setLoyaltyRedeemSession(recovery.loyaltyRedeemSession);
      setView("checkout");
      const qpayPaid = recovery.paymentEntries.some(
        (entry) => entry.method === "QR" && entry.status === "confirmed",
      );
      restoredCardAutoFinalizeRef.current = qpayPaid || recovery.paymentEntries.some(entry => entry.method === "CARD" && entry.status === "confirmed" && getEffectiveCardProvider(registerConfig) === "MINU_AGENT");
      setAutoCheckoutActive(false);
      setScanStatus(qpayPaid ? "success" : "idle");
      setScanMessage(
        qpayPaid
          ? "QR төлбөр хүлээн авсан. “Гүйлгээ батлах” товчийг дарна уу."
          : recovery.paymentEntries.some((entry) => entry.method === "CARD" && entry.status === "confirmed")
            ? "Өмнөх картын төлбөрийг сэргээв. Бараа, дүнгээ хянаж байна. Дахин мөнгө татахгүй."
            : recovery.paymentEntries.some((entry) => entry.status === "confirmed")
              ? "Өмнөх төлбөрийн задаргааг сэргээв. Үлдэгдлээ төлөөд борлуулалтаа дуусгана уу."
              : "Өмнөх төлбөрийг сэргээж, төлөвийг автоматаар шалгаж байна...",
      );
    }
    setCheckoutRecoveryScope(recoveryScope);
  }, [checkoutRecoveryScope, organizationId, recoveryScope, registerConfig?.id, dispatch]);

  useEffect(
    () => () => {
      if (autoFinalizeRetryTimerRef.current !== null) {
        window.clearTimeout(autoFinalizeRetryTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!recoveryScope || checkoutRecoveryScope !== recoveryScope) return;

    if (!hasCheckoutPaymentEvidence(paymentEntries)) {
      restoredCardAutoFinalizeRef.current = false;
      clearQPayCheckoutRecovery(organizationId, registerConfig?.id, clientSaleIdRef.current ?? undefined);
      if (autoFinalizeRetryTimerRef.current !== null) {
        window.clearTimeout(autoFinalizeRetryTimerRef.current);
        autoFinalizeRetryTimerRef.current = null;
      }
      autoFinalizeRetryCountRef.current = 0;
      return;
    }

    if (!clientSaleIdRef.current) {
      clientSaleIdRef.current = state.cart[0]?.employeePricing?.quoteId ?? `sale-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    }
    try { saveQPayCheckoutRecovery(organizationId, {
      registerId: registerConfig?.id,
      cart: state.cart,
      clientSaleId: clientSaleIdRef.current,
      paymentEntries,
      qpayModal,
      loyalty,
      loyaltyRedeemSession,
      creditRepayment: selectedCreditRepayment && creditRepaymentRequestId.current ? { credit: selectedCreditRepayment, requestId: creditRepaymentRequestId.current, shiftId: creditRepaymentShiftId.current ?? undefined } : undefined,
    }); } catch (error: unknown) {
      setScanStatus("not-found");
      setScanMessage(error instanceof Error ? error.message : "Төлбөрийн сэргээх мэдээллийг хадгалж чадсангүй.");
    }
  }, [
    checkoutRecoveryScope,
    recoveryScope,
    registerConfig?.id,
    state.cart,
    loyalty,
    loyaltyRedeemSession,
    organizationId,
    paymentEntries,
    qpayModal,
    selectedCreditRepayment,
  ]);
  const reloadCreditSales = useCallback(async () => {
    if (!organizationId) {
      setCreditSales([]);
      setExpandedCreditCustomerKey(null);
      return;
    }

    setCreditSalesLoading(true);
    setCreditSalesError("");
    try {
      const params = new URLSearchParams({ organizationId });
      if (registerBranchId) params.set("branchId", registerBranchId);
      const credits = await getCreditList<PosCreditListItem>("credits", params);
      setCreditSales(credits);
      setExpandedCreditCustomerKey(null);
    } catch (error: unknown) {
      setCreditSalesError(error instanceof Error ? error.message : "Зээлийн жагсаалт авахад алдаа гарлаа");
    } finally {
      setCreditSalesLoading(false);
    }
  }, [organizationId, registerBranchId]);
  const reloadCreditBorrowers = useCallback(async () => {
    if (!organizationId) {
      setCreditBorrowers([]);
      return;
    }

    try {
      const params = new URLSearchParams({ organizationId });
      const customers = await getCreditList<PosCreditBorrower>("customers", params);
      setCreditBorrowers(customers);
    } catch (error) {
      console.warn("Failed to load POS credit borrowers", error);
      setCreditBorrowers([]);
    }
  }, [organizationId]);
  const [receiptHistory, setReceiptHistory] = useState<PosReceipt[]>([]);
  const [selectedReceiptId, setSelectedReceiptId] = useState("");
  const [receiptHistoryLoading, setReceiptHistoryLoading] = useState(false);
  const [receiptHistoryError, setReceiptHistoryError] = useState("");
  const [receiptReloadToken, setReceiptReloadToken] = useState(0);
  const [shiftHistory, setShiftHistory] = useState<PosShiftHistoryItem[]>([]);
  const [shiftHistoryLoading, setShiftHistoryLoading] = useState(false);
  const [shiftHistoryError, setShiftHistoryError] = useState("");
  const [shiftHistoryReloadToken, setShiftHistoryReloadToken] = useState(0);
  const [shiftHistoryRange, setShiftHistoryRange] = useState<ShiftHistoryRangeId>("7");
  const [selectedShiftHistoryId, setSelectedShiftHistoryId] = useState("");
  const [shiftHistoryReceipts, setShiftHistoryReceipts] = useState<PosReceipt[]>([]);
  const [shiftHistoryReceiptsLoading, setShiftHistoryReceiptsLoading] = useState(false);
  const [shiftHistoryReceiptsError, setShiftHistoryReceiptsError] = useState("");
  const overlayOpen =
    view === "checkout" ||
    showShiftPanel ||
    showShiftHistoryPanel ||
    showCashDrawerPanel ||
    showPosSettings ||
    showCardRecovery ||
    showCustomerDisplaySettings ||
    successOverlay.visible ||
    isCardProcessing ||
    Boolean(pendingEbarimtSale);

  useLockBodyScroll(overlayOpen);

  const selectedReceipt = useMemo(
    () => receiptHistory.find((receipt) => receipt.id === selectedReceiptId) || null,
    [receiptHistory, selectedReceiptId],
  );
  const selectedShiftHistory = useMemo(
    () => shiftHistory.find((item) => item.id === selectedShiftHistoryId) || null,
    [shiftHistory, selectedShiftHistoryId],
  );

  const receiptForPreview = selectedReceipt || lastReceipt;
  const reloadReceiptHistory = useCallback(() => {
    setReceiptReloadToken((value) => value + 1);
  }, []);
  const reloadShiftHistory = useCallback(() => {
    setShiftHistoryReloadToken((value) => value + 1);
  }, []);
  const countedCashItems = useMemo(() => buildCashCount(cashCounts), [cashCounts]);
  const countedCashTotal = useMemo(() => sumCashCount(countedCashItems), [countedCashItems]);
  const closingCashPreview =
    countedCashItems.some((item) => item.count > 0)
      ? countedCashTotal
      : Number(closingCashInput) || 0;
  const expectedCashPreview = drawerSummary?.expectedCash ?? 0;
  const closingDifferencePreview = roundMoney(closingCashPreview - expectedCashPreview);



  useEffect(() => {
    if (!posEnabled) {
      setCreditSales([]);
      setCreditBorrowers([]);
      setExpandedCreditCustomerKey(null);
      return;
    }
    void reloadCreditSales();
    void reloadCreditBorrowers();
  }, [posEnabled, reloadCreditBorrowers, reloadCreditSales]);

  const clearProgressTicker = () => {
    if (progressTickerRef.current !== null) {
      window.clearInterval(progressTickerRef.current);
      progressTickerRef.current = null;
    }
  };

  const startProgressTicker = (baseText: string) => {
    clearProgressTicker();
    let tick = 0;
    setScanStatus("idle");
    setScanMessage(baseText);
    console.info(`[POS] ${baseText}`);

    progressTickerRef.current = window.setInterval(() => {
      tick += 1;
      const dots = ".".repeat((tick % 3) + 1);
      const text = `${baseText}${dots}`;
      setScanMessage(text);
      console.info(`[POS] ${text}`);
    }, 2000);
  };

  const handleCancelCardPayment = async () => {
    const activeRun = cardPaymentRunRef.current;
    if (!activeRun) {
      setIsCardProcessing(false);
      return;
    }

    if (activeRun.provider === "ANDROID_PGW") {
      setMinuCancellationRequested(true);
      clearProgressTicker();
      // The original purchase stays alive. Request cancellation independently
      // of its HTTP response and wait for an authenticated terminal decision.
      setIsCancellingCard(true);
      setPgwCancellationMessage("Цуцлах хүсэлт илгээж байна…");
      try {
        if (registerConfig?.id && usesPairedAndroidPgwCommands(registerConfig) && activeRun.attemptId) {
          const result = await runAndroidPgwCommand({ operation: "cancel", registerId: registerConfig.id, attemptId: activeRun.attemptId });
          if (cardPaymentRunRef.current !== activeRun) return;
          const message = result.status === "PENDING"
            ? "Цуцлах хүсэлт илгээгдлээ. Терминалын эцсийн хариуг хүлээж байна."
            : result.message || "Цуцлалт баталгаажаагүй. Терминалын Cancel товчийг дарж, төлөвийг шалгана уу.";
          setPgwCancellationMessage(message);
          setScanMessage(message);
        } else {
          const message = "Терминалын Cancel товчийг дарж эцсийн хариуг хүлээнэ үү.";
          setPgwCancellationMessage(message);
          setScanMessage(message);
        }
      } catch (error: unknown) {
        if (cardPaymentRunRef.current !== activeRun) return;
        const message = error instanceof Error ? error.message : "Цуцлалт баталгаажаагүй; төлбөрийн төлөвийг шалгана уу.";
        setPgwCancellationMessage(message);
        setScanMessage(message);
      } finally {
        if (!cardPaymentRunRef.current || cardPaymentRunRef.current === activeRun) setIsCancellingCard(false);
      }
      return;
    }
    activeRun.cancelled = true;
    activeRun.abortController.abort();
    if (activeRun.provider === "MINU_AGENT") {
      // Closing the waiting overlay does not cancel a charge at Minu.
      clearProgressTicker();
      cardPaymentRunRef.current = null;
      setCardWaitDeadline(null);
      setIsCardProcessing(false);
      setScanStatus("idle");
      setScanMessage("Minu төлбөрийн төлөвийг автоматаар шалгаж байна. Төлсөн бол дахин карт уншуулахгүй хүлээнэ үү.");
      return;
    }
    setIsCancellingCard(true);
    try {
      if (activeRun.provider === "PUSH_ECR" && activeRun.terminalId) {
        await cancelPushEcr(activeRun.terminalId);
      }
    } catch {
      /* ignore — terminal will timeout on its own */
    } finally {
      setPaymentEntries((prev) => prev.filter((item) => item.id !== activeRun.pendingId));
      clearProgressTicker();
      setAutoCheckoutActive(false);
      setScanStatus("not-found");
      setScanMessage("Картын төлбөр цуцлагдлаа");
      setIsCardProcessing(false);
      setIsCancellingCard(false);
      if (cardPaymentRunRef.current === activeRun) {
        cardPaymentRunRef.current = null;
      }
    }
  };

  const showSuccessOverlay = (text: string, receipt: PosReceipt) => {
    const cash = summarizeCashPayments(receipt.paymentBreakdown ?? []);
    if (cash) setCashChangeReceipt(receipt);
    if (successOverlayTimerRef.current !== null) {
      window.clearTimeout(successOverlayTimerRef.current);
      successOverlayTimerRef.current = null;
    }
    if (customerDisplaySuccessTimerRef.current !== null) {
      window.clearTimeout(customerDisplaySuccessTimerRef.current);
      customerDisplaySuccessTimerRef.current = null;
    }
    setSuccessOverlay({ visible: true, text });
    setCustomerDisplaySuccess({
      text,
      amount: receipt.grandTotal,
      cash,
      saleCompleted: true,
      ts: Date.now(),
    });
    console.info(`[POS] ${text}`);
    successOverlayTimerRef.current = window.setTimeout(() => {
      setSuccessOverlay({ visible: false, text: "" });
      successOverlayTimerRef.current = null;
    }, 1800);
    if (!cash) customerDisplaySuccessTimerRef.current = window.setTimeout(() => {
      setCustomerDisplaySuccess(null);
      customerDisplaySuccessTimerRef.current = null;
    }, 3500);
  };

  const startEbarimtSendDataSync = (source: string) => {
    if (ebarimtSendDataInFlightRef.current) {
      console.info(`[POS] eBarimt sendData already running; skipped ${source}`);
      return;
    }

    ebarimtSendDataInFlightRef.current = true;
    console.info(`[POS] eBarimt sendData started: ${source}`);

    void sendLocalEbarimtData(registerConfig)
      .then((info) => {
        const lastSentDate = info.lastSentDate || "-";
        console.info(`[POS] eBarimt sendData finished: ${source}; lastSentDate=${lastSentDate}`);
        setScanStatus("success");
        setScanMessage(`eBarimt SendData дууслаа. lastSentDate: ${lastSentDate}`);
      })
      .catch((error: any) => {
        const message = error?.message || "eBarimt SendData failed";
        console.warn(`[POS] eBarimt sendData failed: ${source}`, error);
        setScanStatus("not-found");
        setScanMessage(`eBarimt SendData алдаа: ${message}`);
      })
      .finally(() => {
        ebarimtSendDataInFlightRef.current = false;
      });
  };

  const checkEbarimtConnection = async () => {
    if (!registerConfig?.id) {
      setScanStatus("not-found");
      setScanMessage("Эхлээд POS кассаа register/салбартай холбоно уу.");
      return;
    }
    if (!EBARIMT_ENABLED) {
      setScanStatus("not-found");
      setScanMessage("eBarimt үйлчилгээ одоогоор идэвхгүй байна. Админтай холбогдож идэвхжүүлнэ үү.");
      return;
    }
    if (!registerConfig.ebarimtEnabled) {
      setScanStatus("not-found");
      setScanMessage("Энэ POS register дээр eBarimt унтраалттай байна. Admin дээр асаана уу.");
      return;
    }

    setCheckingEbarimt(true);
    setScanStatus("idle");
    setScanMessage("eBarimt PosAPI /rest/info шалгаж байна...");
    try {
      const info = await getLocalEbarimtInfo(registerConfig);
      const merchants =
        info.merchants
          ?.map((merchant) => [merchant.name, merchant.tin].filter(Boolean).join(" / "))
          .filter(Boolean)
          .join(", ") || "-";
      setScanStatus("success");
      setScanMessage(
        `eBarimt OK. POS: ${info.posNo || registerConfig.ebarimtPosNo || "-"}, operatorTIN: ${info.operatorTIN || "-"}, merchants: ${merchants}`,
      );
    } catch (error: any) {
      setScanStatus("not-found");
      setScanMessage(error?.message || "eBarimt PosAPI шалгахад алдаа гарлаа");
    } finally {
      setCheckingEbarimt(false);
    }
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem("vendor_user");
      if (!raw) {
        setPosAccess("disabled");
        return;
      }
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && "organizationId" in parsed && typeof parsed.organizationId === "string") {
        setOrganizationId(parsed.organizationId);
        const role = "role" in parsed && typeof parsed.role === "string" ? parsed.role : "";
        const orgRole = "orgRole" in parsed && typeof parsed.orgRole === "string" ? parsed.orgRole : "";
        setCanLinkLegacyCredit(["ADMIN", "SUPER_ADMIN"].includes(role) || ["OWNER", "ADMIN"].includes(orgRole));
      } else {
        setPosAccess("disabled");
      }
    } catch {
      setPosAccess("disabled");
    }
  }, []);

  useEffect(() => {
    if (!organizationId) return;
    let cancelled = false;

    setPosAccess("checking");

    fetch(`${API}/site-settings`, { cache: "no-store" })
      .then(async (r) => {
        const settings = r.ok
          ? ((await r.json()) as Record<string, unknown>)
          : {};
        if (cancelled) return;
        setMultiPriceEnabled(
          isFeatureEnabled(
            settings,
            MULTI_PRICE_SALES_FEATURE_KEY,
            organizationId,
          ),
        );
        setPosAccess(
          isFeatureEnabled(settings, POS_FEATURE_KEY, organizationId)
            ? "enabled"
            : "disabled",
        );
      })
      .catch(() => {
        if (!cancelled) setPosAccess("disabled");
      });

    return () => {
      cancelled = true;
    };
  }, [organizationId]);

  useEffect(() => {
    if (posAccess === "disabled") {
      router.replace("/dashboard");
    }
  }, [posAccess, router]);

  // Fetch current open shift on load
  useEffect(() => {
    if (!posEnabled) return;
    if (!registerConfig?.id) return;
    const token = localStorage.getItem("vendor_token");
    if (!token) return;
    void loadShift();
  }, [posEnabled, registerConfig?.id, loadShift]);

  useEffect(() => {
    if (!shift?.id) {
      setReceiptHistory([]);
      setSelectedReceiptId("");
      setReceiptHistoryError("");
      setDrawerSummary(null);
      setDrawerError("");
      setCashCounts({});
      return;
    }

    const controller = new AbortController();
    setReceiptHistoryLoading(true);
    setReceiptHistoryError("");

    getReceipts(shift.id, controller.signal)
      .then((items) => {
        setReceiptHistory((previous) => {
          const previousById = new Map(previous.map((receipt) => [receipt.id, receipt]));
          return items.map((receipt) => {
            const previousReceipt = previousById.get(receipt.id);
            if (!receipt.ebarimt && previousReceipt?.ebarimt) {
              return { ...receipt, ebarimt: previousReceipt.ebarimt };
            }
            return receipt;
          });
        });
        setSelectedReceiptId((current) =>
          current && items.some((receipt) => receipt.id === current)
            ? current
            : items[0]?.id || "",
        );
      })
      .catch((error: any) => {
        if (error?.name === "AbortError") return;
        setReceiptHistoryError(error?.message || "Баримтын жагсаалт авахад алдаа гарлаа");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setReceiptHistoryLoading(false);
        }
      });

    return () => controller.abort();
  }, [shift?.id, receiptReloadToken]);

  useEffect(() => {
    if (!shift?.id) return;

    const controller = new AbortController();
    setDrawerLoading(true);
    setDrawerError("");

    getCashDrawerSummary(shift.id, controller.signal)
      .then((summary) => {
        setDrawerSummary(summary);
        if (summary.cashCount.length > 0) {
          setCashCounts(
            Object.fromEntries(
              summary.cashCount.map((item: CashDenominationCount) => [item.denomination, item.count]),
            ) as Record<number, number>,
          );
        }
      })
      .catch((error: any) => {
        if (error?.name === "AbortError") return;
        setDrawerError(error?.message || "Кассын шургуулгын мэдээлэл авахад алдаа гарлаа");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setDrawerLoading(false);
        }
      });

    return () => controller.abort();
  }, [shift?.id]);

  useEffect(() => {
    if (!showShiftHistoryPanel) return;
    if (!registerBranchId) {
      setShiftHistory([]);
      setSelectedShiftHistoryId("");
      setShiftHistoryError("");
      return;
    }

    const controller = new AbortController();
    setShiftHistoryLoading(true);
    setShiftHistoryError("");
    const rangeParams = getShiftHistoryRangeParams(shiftHistoryRange);

    getShiftHistory(
      { branchId: registerBranchId, status: "CLOSED", ...rangeParams },
      controller.signal,
    )
      .then((data) => {
        const shifts = Array.isArray(data.shifts) ? data.shifts : [];
        setShiftHistory(shifts);
        setSelectedShiftHistoryId((current) =>
          current && shifts.some((item) => item.id === current)
            ? current
            : shifts[0]?.id || "",
        );
      })
      .catch((error: any) => {
        if (error?.name === "AbortError") return;
        setShiftHistoryError(error?.message || "Хаалтын түүх авахад алдаа гарлаа");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setShiftHistoryLoading(false);
        }
      });

    return () => controller.abort();
  }, [showShiftHistoryPanel, registerBranchId, shiftHistoryRange, shiftHistoryReloadToken]);

  useEffect(() => {
    if (!showShiftHistoryPanel) return;
    if (!selectedShiftHistoryId) {
      setShiftHistoryReceipts([]);
      setShiftHistoryReceiptsError("");
      return;
    }

    const controller = new AbortController();
    setShiftHistoryReceiptsLoading(true);
    setShiftHistoryReceiptsError("");

    getReceipts(selectedShiftHistoryId, controller.signal)
      .then((items) => setShiftHistoryReceipts(items))
      .catch((error: any) => {
        if (error?.name === "AbortError") return;
        setShiftHistoryReceiptsError(error?.message || "Хаалтын баримтууд авахад алдаа гарлаа");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setShiftHistoryReceiptsLoading(false);
        }
      });

    return () => controller.abort();
  }, [showShiftHistoryPanel, selectedShiftHistoryId]);

  const refreshCashDrawerSummary = useCallback(async () => {
    if (!shift?.id) return null;
    setDrawerLoading(true);
    setDrawerError("");
    try {
      const summary = await getCashDrawerSummary(shift.id);
      setDrawerSummary(summary);
      return summary;
    } catch (error: any) {
      setDrawerError(error?.message || "Кассын шургуулгын мэдээлэл авахад алдаа гарлаа");
      return null;
    } finally {
      setDrawerLoading(false);
    }
  }, [shift?.id]);

  const handleReceiptVoided = useCallback(
    (message: string) => {
      reloadProducts();
      reloadReceiptHistory();
      void refreshCashDrawerSummary();
      setScanStatus("success");
      setScanMessage(message);
    },
    [reloadProducts, reloadReceiptHistory, refreshCashDrawerSummary],
  );

  const printPlainReport = (title: string, lines: string[]) => {
    if (typeof window === "undefined") return;
    printThermalDocument({
      bodyHtml: `<pre>${escapeHtml([title, "", ...lines].join("\n"))}</pre>`,
    });
  };

  const printCashDrawerReport = (summary = drawerSummary) => {
    if (!summary) return;
    const eventLines =
      summary.events.length === 0
        ? ["Шургуулгын хөдөлгөөн алга"]
        : summary.events.map((event) => {
            const label =
              event.type === "PAID_IN"
                ? "Орлого нэмсэн"
                : event.type === "PAID_OUT"
                  ? "Зарлага гаргасан"
                  : "Шургуулга нээсэн";
            return `${formatDateTime(event.createdAt)}  ${label}  ${formatMoney(event.amount)}${event.note ? `  ${event.note}` : ""}`;
          });
    const countLines =
      summary.cashCount.length === 0
        ? ["Тооллого: -"]
        : summary.cashCount
            .filter((item) => item.count > 0)
            .map((item) => `${formatMoney(item.denomination)} x ${item.count} = ${formatMoney(item.total)}`);

    printPlainReport("Кассын шургуулгын тайлан", [
      "КАССЫН ШУРГУУЛГЫН ТАЙЛАН",
      "--------------------------------",
      `Салбар: ${summary.shift.branchName || registerConfig?.branch.name || "-"}`,
      `Касс: ${summary.shift.registerName || registerConfig?.name || "-"}`,
      `Кассчин: ${summary.shift.cashierName}`,
      `Нээсэн: ${formatDateTime(summary.shift.openedAt)}`,
      `Хаасан: ${formatDateTime(summary.shift.closedAt)}`,
      "--------------------------------",
      `Эхлэх мөнгө: ${formatMoney(summary.openingCash)}`,
      `Бэлэн борлуулалт: ${formatMoney(summary.cashSales)}`,
      `Орлого нэмсэн: ${formatMoney(summary.paidIn)}`,
      `Зарлага гаргасан: ${formatMoney(summary.paidOut)}`,
      `Тооцоолсон бэлэн: ${formatMoney(summary.expectedCash)}`,
      `Тоолсон бэлэн: ${summary.countedCash === null ? "-" : formatMoney(summary.countedCash)}`,
      `Зөрүү: ${summary.cashDifference === null ? "-" : formatMoney(summary.cashDifference)}`,
      "--------------------------------",
      ...countLines,
      "--------------------------------",
      ...eventLines,
    ]);
  };

  const printNoSaleSlip = () => {
    printPlainReport("Кассын шургуулга нээх", [
      "КАССЫН ШУРГУУЛГА НЭЭХ",
      "--------------------------------",
      `Касс: ${registerConfig?.name || "-"}`,
      `Кассчин: ${shift?.cashierName || "-"}`,
      `Цаг: ${formatDateTime(new Date().toISOString())}`,
    ]);
  };

  const triggerCashDrawerKick = async () => {
    const bridgeUrl =
      typeof window !== "undefined"
        ? localStorage.getItem("mgl_cash_drawer_bridge_url")?.replace(/\/$/, "")
        : "";
    if (!bridgeUrl) {
      printNoSaleSlip();
      return;
    }
    try {
      await fetch(`${bridgeUrl}/drawer/open`, { method: "POST" });
    } catch {
      printNoSaleSlip();
    }
  };

  const handleCreateDrawerEvent = async (type: CashDrawerEventType = drawerEventType) => {
    if (!shift?.id || drawerSubmittingRef.current) return;
    drawerSubmittingRef.current = true;
    const signature = JSON.stringify([shift.id, type, drawerEventAmount, drawerEventNote]);
    if (drawerAttemptRef.current?.signature !== signature) {
      drawerAttemptRef.current = { signature, requestId: crypto.randomUUID() };
    }
    setDrawerEventSubmitting(true);
    setDrawerError("");
    try {
      const result = await createCashDrawerEvent({
        shiftId: shift.id,
        requestId: drawerAttemptRef.current.requestId,
        type,
        amount: type === "OPEN_DRAWER" ? 0 : Number(drawerEventAmount) || 0,
        note: type === "OPEN_DRAWER" ? drawerEventNote || "Борлуулалтгүй шургуулга нээсэн" : drawerEventNote,
      });
      setDrawerSummary(result.summary);
      drawerAttemptRef.current = null;
      setDrawerEventAmount("");
      setDrawerEventNote("");
      setScanStatus("success");
      setScanMessage(
        type === "PAID_IN"
          ? "Орлого бүртгэгдлээ"
          : type === "PAID_OUT"
            ? "Зарлага бүртгэгдлээ"
            : "Шургуулга нээсэн бүртгэл үүслээ",
      );
      if (type === "OPEN_DRAWER") {
        await triggerCashDrawerKick();
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Кассын шургуулгын хөдөлгөөн бүртгэхэд алдаа гарлаа";
      setDrawerError(message);
      setScanStatus("not-found");
      setScanMessage(message);
    } finally {
      drawerSubmittingRef.current = false;
      setDrawerEventSubmitting(false);
    }
  };

  const [orgRegisters, setOrgRegisters] = useState<RegisterConfig[]>([]);
  const [showRegisterPicker, setShowRegisterPicker] = useState(false);

  useEffect(() => {
    setOrgRegisters([]);
    setShowRegisterPicker(false);
    if (!posEnabled || !organizationId) {
      setRegisterConfig(null);
      return;
    }

    let cancelled = false;
    setRegisterConfig((current) =>
      current?.organizationId === organizationId && current.mode === "RETAIL" ? current : null,
    );

    const registerId =
      localStorage.getItem(registerStorageKey) ||
      localStorage.getItem(POS_REGISTER_ID_KEY);
    if (!registerId) return;

    fetchRegisterConfig(registerId)
      .then((config) => {
        if (config.organizationId !== organizationId) {
          throw new Error("POS register belongs to another organization");
        }
        if (cancelled) return;
        localStorage.setItem(registerStorageKey, config.id);
        localStorage.removeItem(POS_REGISTER_ID_KEY);
        setRegisterConnectionError("");
        setRegisterConfig(config);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        localStorage.removeItem(registerStorageKey);
        localStorage.removeItem(POS_REGISTER_ID_KEY);
        setRegisterConnectionError(error instanceof Error ? error.message : "Кассын тохиргоо авч чадсангүй.");
        setRegisterConfig(null);
      });

    return () => {
      cancelled = true;
    };
  }, [organizationId, posEnabled, registerStorageKey]);

  // Auto-discover org registers when no register is loaded yet
  useEffect(() => {
    if (!posEnabled) return;
    if (registerConfig) return; // already connected
    if (!organizationId) return;
    const token = localStorage.getItem("vendor_token");
    if (!token) return;

    let cancelled = false;
    fetchOrgRegisters()
      .then((list: RegisterConfig[]) => {
        if (cancelled) return;
        const ownRegisters = Array.isArray(list)
          ? list.filter((register) => register.organizationId === organizationId && register.mode === "RETAIL")
          : [];
        if (ownRegisters.length === 0) return;
        if (ownRegisters.length === 1) {
          // Only one register — auto-connect
          localStorage.setItem(registerStorageKey, ownRegisters[0].id);
          localStorage.removeItem(POS_REGISTER_ID_KEY);
          setRegisterConnectionError("");
          setRegisterConfig(ownRegisters[0]);
        } else {
          // Multiple registers — let vendor choose
          setOrgRegisters(ownRegisters);
          setShowRegisterPicker(true);
        }
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setRegisterDiscoveryDoneFor(organizationId); });
    return () => { cancelled = true; };
  }, [organizationId, posEnabled, registerConfig, registerStorageKey]);

  // Load branches whenever setup panel opens
  useEffect(() => {
    if (!showSetupPanel || !organizationId) return;
    authFetch(`${API}/admin/branches?organizationId=${organizationId}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((data: { id: string; name: string }[]) => {
        setSetupBranches(Array.isArray(data) ? data : []);
        if (data.length > 0 && !setupBranchId) setSetupBranchId(data[0].id);
      })
      .catch(() => {});
  }, [showSetupPanel, organizationId]);

  const handleSelfRegister = async () => {
    if (blockQPayCartMutation()) return;
    if (!setupName.trim() || !setupBranchId) {
      setSetupError("Нэр болон салбараа сонгоно уу.");
      return;
    }
    const token = localStorage.getItem("vendor_token");
    if (!token) {
      setSetupError("Нэвтрэлтийн хугацаа дууссан байна. Дахин нэвтэрнэ үү.");
      return;
    }

    setSetupRegistering(true);
    setSetupError("");
    try {
      const res = await fetch(`${API}/pos/registers/self-claim`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          organizationId,
          branchId: setupBranchId,
          name: setupName.trim(),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setSetupError(err.message || "Бүртгэхэд алдаа гарлаа.");
        return;
      }
      const created = await res.json();
      localStorage.setItem(registerStorageKey, created.id);
      localStorage.removeItem(POS_REGISTER_ID_KEY);
      setRegisterConfig(created);
      setShowSetupPanel(false);
      setSetupName("");
    } catch {
      setSetupError("Сервертэй холбогдоход алдаа гарлаа.");
    } finally {
      setSetupRegistering(false);
    }
  };

  const handleConnectExisting = () => {
    if (blockQPayCartMutation()) return;
    const id = setupExistingId.trim();
    if (!id) return;
    setSetupRegistering(true);
    setSetupError("");
    fetchRegisterConfig(id)
      .then((cfg) => {
        if (blockQPayCartMutation()) return;
        if (cfg.organizationId !== organizationId) {
          throw new Error("Register ID нь өөр байгууллагад харьяалагдаж байна.");
        }
        localStorage.setItem(registerStorageKey, cfg.id);
        localStorage.removeItem(POS_REGISTER_ID_KEY);
        setRegisterConnectionError("");
        setRegisterConfig(cfg);
        setShowSetupPanel(false);
        setSetupExistingId("");
      })
      .catch((error: Error) =>
        setSetupError(error.message || "Register ID олдсонгүй эсвэл идэвхгүй байна."),
      )
      .finally(() => setSetupRegistering(false));
  };

  const handleDisconnectRegister = () => {
    if (blockQPayCartMutation()) return;
    localStorage.removeItem(registerStorageKey);
    localStorage.removeItem(POS_REGISTER_ID_KEY);
    setRegisterConfig(null);
    setShowSetupPanel(false);
    setSetupError("");
  };

  useEffect(() => {
    if (!posEnabled || view !== "register") return;

    const focusScannerInput = () => {
      scannerInputRef.current?.focus({ preventScroll: true });
    };

    focusScannerInput();
    const animationFrame = window.requestAnimationFrame(focusScannerInput);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [posEnabled, view]);

  useEffect(() => {
    return () => {
      if (cardPaymentRunRef.current) {
        cardPaymentRunRef.current.cancelled = true;
        cardPaymentRunRef.current.abortController.abort();
        cardPaymentRunRef.current = null;
      }
      clearProgressTicker();
      if (successOverlayTimerRef.current !== null) {
        window.clearTimeout(successOverlayTimerRef.current);
      }
      if (customerDisplaySuccessTimerRef.current !== null) {
        window.clearTimeout(customerDisplaySuccessTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!posEnabled) return;
    const channel = createCustomerDisplayChannel();
    syncChannelRef.current = channel;
    if (channel) channel.onmessage = (event: MessageEvent<unknown>) => {
      if (event.data === CUSTOMER_DISPLAY_REQUEST && customerPayloadRef.current)
        sendCustomerDisplayPayload(customerPayloadRef.current, channel);
    };
    return () => {
      syncChannelRef.current?.close();
      syncChannelRef.current = null;
    };
  }, [posEnabled]);

  useEffect(() => {
    const savedTheme = readDisplayStorage(CUSTOMER_DISPLAY_THEME_STORAGE_KEY, () => localStorage);
    if (isCustomerDisplayThemeId(savedTheme)) {
      setCustomerDisplayTheme(savedTheme);
    }
  }, []);

  const updateCustomerDisplayTheme = useCallback(
    (theme: CustomerDisplayThemeId) => {
      setCustomerDisplayTheme(theme);
      try { localStorage.setItem(CUSTOMER_DISPLAY_THEME_STORAGE_KEY, theme); } catch { /* The selected theme still works in memory. */ }
    },
    [],
  );

  const categories = useMemo(() => {
    const cats = new Set(products.map(p => p.categoryName || "Бусад"));
    return ["Бүгд", ...Array.from(cats).sort()];
  }, [products]);

  const lowerSearch = searchInput.trim().toLowerCase();
  const filtered = useMemo(() => {
    let result = products;
    if (selectedCategory !== "Бүгд") {
      result = result.filter((item) => (item.categoryName || "Бусад") === selectedCategory);
    }
    if (!lowerSearch) return result;
    const score = createPosProductSearchScorer(lowerSearch);
    return result
      .map((product) => ({ product, score: score(product) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ product }) => product);
  }, [products, lowerSearch, selectedCategory]);

  const filteredCreditGroups = useMemo(() => {
    const groups = new Map<string, PosCreditCustomerGroup>();

    creditSales.forEach((credit) => {
      const creditText = [
        credit.borrowerName,
        credit.borrowerPhone,
        credit.employeeName,
        credit.receiptNo,
        credit.borrowerId,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      const matchingLines = credit.lines.filter((line) => {
        if (!lowerSearch) return true;
        const lineText = [
          line.productName,
          line.productSku,
          line.productId,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return creditText.includes(lowerSearch) || lineText.includes(lowerSearch);
      });

      if (matchingLines.length === 0) return;

      const groupKey = creditBorrowerGroupKey(credit);
      const existing =
        groups.get(groupKey) ||
        {
          key: groupKey,
          borrowerName: credit.borrowerName,
          borrowerPhone: credit.borrowerPhone,
          borrowerUserId: credit.borrowerUserId ?? null,
          employeeName: credit.employeeName,
          creditCount: 0,
          principalAmount: 0,
          totalInterest: 0,
          totalDue: 0,
          rows: [],
          creditIds: new Set<string>(),
        };

      if (!existing.creditIds.has(credit.id)) {
        existing.creditIds.add(credit.id);
        existing.creditCount += 1;
        existing.principalAmount = roundMoney(existing.principalAmount + credit.principalAmount);
        existing.totalInterest = roundMoney(existing.totalInterest + credit.totalInterest);
        existing.totalDue = roundMoney(existing.totalDue + credit.totalDue);
      }

      matchingLines.forEach((line) => {
        existing.rows.push({ credit, line });
      });
      groups.set(groupKey, existing);
    });

    return Array.from(groups.values()).sort((left, right) =>
      left.borrowerName.localeCompare(right.borrowerName, "mn"),
    );
  }, [creditSales, lowerSearch]);

  const filteredCreditRowCount = useMemo(
    () => filteredCreditGroups.reduce((sum, group) => sum + group.rows.length, 0),
    [filteredCreditGroups],
  );

  const confirmedPaid = useMemo(
    () =>
      roundMoney(
        paymentEntries
          .filter((item) => item.status === "confirmed")
          .reduce((sum, item) => sum + item.amount, 0),
      ),
    [paymentEntries],
  );

  const appliedLoyaltyRedeem = useMemo(() => {
    if (loyalty.mode !== "REDEEM" || !loyalty.found) return 0;
    if (
      loyaltyRedeemSession?.status !== "CONFIRMED" ||
      loyaltyRedeemSession.requestedPoints !== Math.floor(loyalty.redeemPoints || 0)
    ) {
      return 0;
    }
    return Math.max(0, Math.min(loyalty.balance, totals.grandTotal, Math.floor(loyalty.redeemPoints || 0)));
  }, [
    loyalty.balance,
    loyalty.found,
    loyalty.mode,
    loyalty.redeemPoints,
    loyaltyRedeemSession?.requestedPoints,
    loyaltyRedeemSession?.status,
    totals.grandTotal,
  ]);

  const payableTotal = useMemo(
    () => Math.max(0, roundMoney(totals.grandTotal - appliedLoyaltyRedeem)),
    [totals.grandTotal, appliedLoyaltyRedeem],
  );

  const remaining = useMemo(
    () => Math.max(0, roundMoney(payableTotal - confirmedPaid)),
    [payableTotal, confirmedPaid],
  );

  const hasPendingPayment = useMemo(
    () => paymentEntries.some((item) => item.status === "pending"),
    [paymentEntries],
  );

  const loyaltyReady = (loyalty.mode === "NONE" ||
      (loyalty.found &&
        loyalty.phone.replace(/\D/g, "").length >= 6 &&
        (loyalty.mode !== "REDEEM" ||
          (loyaltyRedeemSession?.status === "CONFIRMED" &&
            loyaltyRedeemSession.requestedPoints === Math.floor(loyalty.redeemPoints || 0)))));

  const finalizationBlocker = checkoutFinalizationBlocker({
    registerReady: Boolean(registerConfig?.branchId),
    shiftLoading,
    shiftError,
    hasShift: Boolean(shift?.id),
    shiftRegisterMismatch,
    loyaltyReady,
    hasPendingPayment,
    confirmedPaid,
    payableTotal,
  });

  const canFinalizeSale =
    !deferringCheckout &&
    state.cart.length > 0 &&
    (paymentEntries.length > 0 || payableTotal <= 0) &&
    remaining <= 0 &&
    Math.round(confirmedPaid * 100) === Math.round(payableTotal * 100) &&
    !hasPendingPayment &&
    !isCardProcessing &&
    !creditRepaymentSubmitting &&
    loyaltyReady;

  const selectedByCode = productCatalog.findProduct?.(lastScannedCode) ?? null;

  useEffect(() => {
    if (!canResumePaidCheckout({ hasConfirmedBankPayment: restoredCardAutoFinalizeRef.current, canFinalizeSale, hasBasket: state.cart.length > 0, blocked: Boolean(finalizationBlocker) })) return;
    restoredCardAutoFinalizeRef.current = false;
    setAutoCheckoutActive(true);
  }, [canFinalizeSale, finalizationBlocker, registerConfig, state.cart.length]);

  const attachRecoveredCard = (payment: VerifiedCardRecovery) => {
    if (!registerConfig || !shift || selectedCreditRepayment || paymentEntries.length > 0 || !state.cart.length || Math.round(payment.amount * 100) !== Math.round(totals.grandTotal * 100)) {
      throw new Error("Сагс эсвэл төлбөр өөрчлөгдсөн байна. Бараа, төлбөрөө дахин шалгана уу.");
    }
    assertRetailCheckoutContext(registerConfig, shift, organizationId);
    clientSaleIdRef.current = `card-recovery-${payment.attemptId}`;
    const entries: CheckoutPaymentEntry[] = [{ id: `recovery-${payment.attemptId}`, method: "CARD", status: "confirmed", amount: payment.amount, attemptId: payment.attemptId, transactionId: payment.transactionId }];
    saveQPayCheckoutRecovery(organizationId, { registerId: registerConfig.id, cart: state.cart, clientSaleId: clientSaleIdRef.current, paymentEntries: entries, qpayModal: null, loyalty: initialLoyaltyState, loyaltyRedeemSession: null });
    setPaymentEntries(entries);
    setLoyalty(initialLoyaltyState);
    setLoyaltyRedeemSession(null);
    setPaymentMethod("CARD");
    setQpayModal(null);
    setAutoCheckoutActive(false);
    setShowCardRecovery(false);
    setView("checkout");
    setScanStatus("success");
    setScanMessage("Minu өмнөх төлбөрийг баталлаа. Бараа, дүнгээ хянаж “Гүйлгээ батлах” дарна уу. Дахин мөнгө татахгүй.");
  };


  const blockQPayCartMutation = () => {
    if (!deferringCheckoutRef.current && !showCardRecovery && !qpayCreatingRef.current && !cardPaymentRunRef.current && !hasProtectedCheckoutPayment(paymentEntries)) {
      if (clientSaleIdRef.current && state.cart.length && registerConfig?.id && !selectedCreditRepayment && qrCheckedEmptyScopeRef.current !== qpayCheckoutFingerprint(buildQrCheckoutScope(clientSaleIdRef.current))) {
        void recoverMissingQrBeforeAction().then(recovered => {
          if (!recovered) { setScanStatus("idle"); setScanMessage("Өмнөх QR төлбөр үлдээгүйг шалгалаа. Сагсны өөрчлөлтөө дахин хийнэ үү."); }
        }).catch((error: unknown) => { setScanStatus("not-found"); setScanMessage(error instanceof Error ? error.message : "Өмнөх QR төлбөрийг шалгаж чадсангүй. Сагсыг өөрчлөөгүй."); });
        return true;
      }
      return false;
    }
    setScanStatus("not-found");
    setScanMessage("Төлбөртэй сагсыг өөрчлөх боломжгүй. Төлбөрийн төлөвөө шалгаж, борлуулалтаа дуусгана уу.");
    return true;
  };

  const resetCreditRepaymentMode = (saleCompleted = false) => {
    clearQPayCheckoutRecovery(organizationId, registerConfig?.id, clientSaleIdRef.current ?? undefined, saleCompleted);
    if (cardPaymentRunRef.current) {
      cardPaymentRunRef.current.cancelled = true;
      cardPaymentRunRef.current.abortController.abort();
      cardPaymentRunRef.current = null;
    }
    clearProgressTicker();
    setIsCardProcessing(false);
    setAutoCheckoutActive(false);
    setPaymentEntries([]);
    setPaymentFeedback({});
    setQpayModal(null);
    setSelectedCreditRepayment(null);
    creditRepaymentRequestId.current = null;
    creditRepaymentShiftId.current = null;
    setPaymentMethod("CASH");
    setLoyalty(initialLoyaltyState);
    setLoyaltyRedeemSession(null);
    clientSaleIdRef.current = null;
  };

  const archiveCurrentPaidCardCheckout = async (pending = false) => {
    if (deferringCheckoutRef.current || saleLoading || autoFinalizing || isCardProcessing ||
        !registerConfig || !clientSaleIdRef.current || selectedCreditRepayment ||
        !(pending ? canArchivePendingCardCheckout(paymentEntries) : canArchivePaidCardCheckout(paymentEntries))) return;
    deferringCheckoutRef.current = true;
    setDeferringCheckout(true);
    setAutoCheckoutActive(false);
    if (autoFinalizeRetryTimerRef.current !== null) {
      window.clearTimeout(autoFinalizeRetryTimerRef.current);
      autoFinalizeRetryTimerRef.current = null;
    }
    try {
      const clientSaleId = clientSaleIdRef.current;
      const archiveId = await archivePaidCardCheckout({ organizationId, registerId: registerConfig.id, clientSaleId, pending,
        archive: snapshot => posRequest<{ archiveId: string }>("/pos/payments/recovery/archive", {
          method: "POST", signal: AbortSignal.timeout(15_000), body: { organizationId, registerId: registerConfig.id, clientSaleId, snapshot, reason: pending ? "PENDING_CARD_CHECKOUT" : "PAID_CARD_CHECKOUT" },
        }),
      });
      if (clientSaleIdRef.current !== clientSaleId) return;
      resetCreditRepaymentMode();
      dispatch({ type: "clear-cart" });
      setView("register");
      setScanStatus("idle");
      setScanMessage(`Өмнөх картын захиалгыг тусад нь хадгаллаа. Дараагийн борлуулалтаа эхлүүлнэ үү. Лавлах: ${archiveId}`);
    } catch (error: unknown) {
      setScanStatus("not-found");
      setScanMessage(error instanceof Error ? error.message : "Сагсыг тусад нь хадгалж чадсангүй.");
    } finally { deferringCheckoutRef.current = false; setDeferringCheckout(false); }
  };

  const finishTimedOutMinuCheckout = useEventCallback(() => {
    if (deferringCheckoutRef.current ||
        getEffectiveCardProvider(registerConfig) !== "MINU_AGENT" || !registerConfig) return;
    const entry = paymentEntries.find(item => item.method === "CARD" && item.status === "pending" && item.attemptId);
    if (!entry?.attemptId) return;
    // Keep confirmed split payments on their original checkout.
    if (paymentEntries.some(item => item.status === "confirmed" || item.method === "QR")) return;
    deferringCheckoutRef.current = true;
    try {
      void expireCardCheckout(registerConfig.id, entry.attemptId).catch(() => {
        // The next authorization and server cleanup also expire this wait.
      });
      resetCreditRepaymentMode();
      setCardWaitDeadline(null);
      dispatch({ type: "clear-cart" });
      setView("register");
      setScanStatus("idle");
      setScanMessage("30 секундэд картын хариу ирсэнгүй. Дараагийн захиалгаа эхлүүлнэ үү.");
    } finally { deferringCheckoutRef.current = false; }
  });

  useEffect(() => {
    if (!isCardProcessing && paymentFeedback.CARD?.kind === "unknown") void finishTimedOutMinuCheckout();
  }, [isCardProcessing, paymentFeedback.CARD?.kind, paymentEntries, organizationId, registerConfig, selectedCreditRepayment, finishTimedOutMinuCheckout]);

  const addRegisterProduct = (product: (typeof products)[number]) => {
    if (blockQPayCartMutation()) return { ok: false as const, reason: "payment-active" as const };
    if (selectedCreditRepayment) {
      dispatch({ type: "clear-cart" });
      resetCreditRepaymentMode();
    }
    return addProduct(product);
  };

  const handleRegisteredProduct = (product: (typeof products)[number]) => {
    const result = addRegisterProduct(product);
    if (!result.ok) {
      setScanStatus("not-found");
      setScanMessage(`Бараа бүртгэгдсэн ч үлдэгдэл хүрэлцэхгүй байна: ${product.name}`);
      return;
    }

    unknownBarcode.close();
    reloadProducts();
    setSearchInput("");
    keyBufferRef.current = "";
    lastKeyTsRef.current = 0;
    if (scannerInputRef.current) scannerInputRef.current.value = "";
    setScanStatus("success");
    setScanMessage(`Өөрийн санд оруулаад сагсанд нэмлээ: ${product.name}`);
    scannerInputRef.current?.focus();
    paymentSectionRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const openLegacyCreditBorrowerLink = (group: PosCreditCustomerGroup) => {
    if (!canLinkLegacyCredit || group.borrowerUserId || creditRepaymentSubmitting || paymentEntries.length) return;
    const credits = [...new Map(group.rows.map(row => [row.credit.id, row.credit])).values()];
    const first = credits[0];
    if (!first) return;
    setCreditBorrowerLinkChoice({
      creditSaleIds: credits.map(credit => credit.id),
      expectedCredits: credits.map(credit => ({ id: credit.id, customerId: credit.customerId, borrowerId: credit.borrowerId,
        borrowerPhone: credit.borrowerPhone, borrowerUserId: credit.borrowerUserId ?? null })),
      borrowerName: first.borrowerName, borrowerPhone: first.borrowerPhone, totalDue: group.totalDue,
      targetType: first.targetType === "COMPANY" ? "COMPANY" : "CUSTOMER", companyName: first.targetType === "COMPANY" ? first.borrowerName : undefined,
    });
  };

  const handleSelectCreditRepayment = (credit: PosCreditListItem) => {
    if (!blockQPayCartMutation()) setCreditRepaymentChoice(credit);
  };

  const handleSelectCreditGroupRepayment = (group: PosCreditCustomerGroup) => {
    if (blockQPayCartMutation()) return;
    const selection = buildBulkCreditRepaymentSelection(group);
    if (selection) setCreditRepaymentChoice(selection);
  };

  const startCreditRepayment = (amount: number) => {
    if (!creditRepaymentChoice || blockQPayCartMutation()) return;
    const credit = { ...creditRepaymentChoice, repaymentAmount: amount };
    const lines = buildCreditRepaymentCartLines(credit);
    if (!lines.length) { setScanMessage("Зээлийн барааны мэдээлэл хоосон байна."); return; }
    resetCreditRepaymentMode();
    dispatch({ type: "clear-cart" });
    lines.forEach(line => dispatch({ type: "add-line", payload: line }));
    setSelectedCreditRepayment(credit);
    creditRepaymentRequestId.current = crypto.randomUUID();
    creditRepaymentShiftId.current = null;
    setCreditRepaymentChoice(null);
    setPaymentMethod("CASH");
    setView("register");
    setScanStatus("success");
    setScanMessage(`${credit.borrowerName}: ${formatMoney(amount)} төлнө. Төлсний дараах үлдэгдэл ${formatMoney(roundMoney(credit.totalDue - amount))}.`);
    paymentSectionRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const finalizeCreditRepayment = async () => {
    const credit = selectedCreditRepayment;
    if (!credit) return;
    const creditIds = credit.creditIds?.length ? credit.creditIds : [credit.id];
    const isBulkRepayment = creditIds.length > 1;
    const repaymentLabel = isBulkRepayment
      ? `${credit.borrowerName} нийт ${creditIds.length} зээл`
      : `${credit.borrowerName} зээл`;

    const confirmedPayments = paymentEntries.filter((item) => item.status === "confirmed");
    if (confirmedPayments.length !== 1) {
      setScanStatus("not-found");
      setScanMessage("Сонгосон дүнг нэг төлбөрөөр баталгаажуулна уу.");
      return;
    }

    const payment = confirmedPayments[0];
    if (payment.method === "CREDIT") {
      setScanStatus("not-found");
      setScanMessage("Зээлийг дахин зээлээр төлөх боломжгүй.");
      return;
    }

    if (payment.method === "CASH" && !shift?.id) {
      setScanStatus("not-found");
      setScanMessage("Бэлэн төлөлт бүртгэхийн өмнө ээлжээ нээнэ үү.");
      setShowShiftPanel(true);
      return;
    }

    const paidAmount = roundMoney(payment.amount);
    const dueAmount = roundMoney(credit.repaymentAmount ?? credit.totalDue);
    if (Math.round(paidAmount * 100) !== Math.round(dueAmount * 100)) {
      setScanStatus("not-found");
      setScanMessage(`Зээлийн төлөх дүн ${formatMoney(dueAmount)} байна.`);
      return;
    }

    if (!creditRepaymentRequestId.current) creditRepaymentRequestId.current = crypto.randomUUID();
    creditRepaymentShiftId.current ??= shift?.id ?? null;
    setCreditRepaymentSubmitting(true);
    try {
      const response = await authFetch(isBulkRepayment
        ? `${API}/pos/credit-sales/pay-bulk`
        : `${API}/pos/credit-sales/${encodeURIComponent(credit.id)}/pay`, {
        method: "POST",
        body: JSON.stringify(
          isBulkRepayment
            ? {
                creditSaleIds: creditIds,
                requestId: creditRepaymentRequestId.current,
                amount: paidAmount,
                paymentMethod: payment.method,
                qpayInvoiceId: payment.invoiceId,
                cardAttemptId: payment.attemptId,
                shiftId: creditRepaymentShiftId.current || undefined,
                note: `POS bulk credit repayment ${credit.borrowerName}`,
              }
            : {
                requestId: creditRepaymentRequestId.current,
                amount: paidAmount,
                paymentMethod: payment.method,
                qpayInvoiceId: payment.invoiceId,
                cardAttemptId: payment.attemptId,
                shiftId: creditRepaymentShiftId.current || undefined,
                note: `POS credit repayment ${credit.receiptNo}`,
              },
        ),
      });
      const data: { message?: string; repaymentId?: string; remainingDue?: number; allocations?: Array<{ creditSaleId: string; amount: number }>; ebarimt?: Awaited<ReturnType<typeof issueLocalEbarimtReceipt>> } = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Зээлийн төлөлт бүртгэхэд алдаа гарлаа");
      if (!data.repaymentId) throw new Error("Төлөлтийн лавлах дугаар ирсэнгүй. Дахин төлүүлэхгүйгээр төлөлтийн түүхийг шалгана уу.");
      const fiscalKey = `credit-payment:${data.repaymentId}`;
      const partialHistory = paidAmount < credit.totalDue || Number(credit.paidAmount || 0) > 0 || Boolean(credit.credits?.some(item => Number(item.paidAmount || 0) > 0));
      const paymentBreakdown: SalePaymentLine[] = [
        {
          method: payment.method,
          amount: paidAmount,
          attemptId: payment.attemptId,
          transactionId: payment.transactionId,
          invoiceId: payment.invoiceId,
        },
      ];
      let repaymentReceipt = buildCreditRepaymentEbarimtReceipt({
        credit: { ...credit, repaymentAllocations: data.allocations },
        payment: paymentBreakdown[0]!,
        branchName: registerConfig?.branch.name || credit.receiptNo,
        cashierName: shift?.cashierName || "POS",
      });
      repaymentReceipt = { ...repaymentReceipt, id: fiscalKey };
      let repaymentMessage = `${repaymentLabel}: ${formatMoney(paidAmount)} төлөгдлөө. Үлдэгдэл ${formatMoney(Number(data.remainingDue || 0))}.`;

      if (data.ebarimt?.status === "SUCCESS") {
        repaymentReceipt = { ...repaymentReceipt, ebarimt: mapEbarimtPayload(data.ebarimt) };
        acknowledgeEbarimtAttachment(organizationId, fiscalKey);
      } else if (effectiveEbarimtEnabled) {
        try {
          setScanStatus("idle");
          setScanMessage("Зээлийн төлөлтийн eBarimt баримт үүсгэж байна...");
          const ebarimtPayload = await issueRecoverableEbarimt(organizationId, fiscalKey,
            beforeDispatch => issueLocalEbarimtReceipt(repaymentReceipt, paymentBreakdown, registerConfig, undefined, beforeDispatch),
            undefined, repaymentReceipt.receiptNo);
          repaymentReceipt = { ...repaymentReceipt, ebarimt: mapEbarimtPayload(ebarimtPayload) };
          try {
            await attachEbarimtReceipt(fiscalKey, ebarimtPayload);
            acknowledgeEbarimtAttachment(organizationId, fiscalKey);
            repaymentMessage += " eBarimt хадгалагдлаа.";
          } catch (saveError: unknown) {
            // A successful local bill remains READY until attachment succeeds;
            // the ordinary retry loop routes this key back to the credit ledger.
            console.warn("Credit fiscal attachment pending", saveError);
            repaymentMessage += " eBarimt үүссэн; серверийн хадгалалтыг автоматаар дахин оролдоно. Дахин баримт үүсгэхгүй.";
          }
          if (!isBulkRepayment && !partialHistory) {
            await attachEbarimtReceipt(credit.saleId, ebarimtPayload).catch((error: unknown) => {
              console.warn("Original credit sale fiscal attachment pending", error);
            });
          }
          startEbarimtSendDataSync(`credit repayment ${credit.receiptNo}`);
        } catch (ebarimtError: unknown) {
          const errorMessage = ebarimtError instanceof Error ? ebarimtError.message : "eBarimt баримт үүсгэхэд алдаа гарлаа";
          const pendingFiscal = hasPendingEbarimtIssue(organizationId, fiscalKey);
          repaymentReceipt = { ...repaymentReceipt, ebarimt: {
            status: pendingFiscal ? "PENDING" : "FAILED", error: errorMessage, syncedAt: new Date().toISOString(),
          } };
          repaymentMessage += ` eBarimt: ${errorMessage}`;
        }
      }

      dispatch({ type: "clear-cart" });
      resetCreditRepaymentMode(true);
      setListMode("credits");
      setScanStatus("success");
      setScanMessage(`${repaymentLabel} төлөлт амжилттай бүртгэгдлээ.`);
      showSuccessOverlay("Зээлийн төлөлт амжилттай", repaymentReceipt);
      setScanMessage(repaymentMessage);
      setReceiptHistory((items) => [repaymentReceipt, ...items.filter((item) => item.id !== repaymentReceipt.id)]);
      setSelectedReceiptId(repaymentReceipt.id);
      void reloadCreditSales();
      void refreshCashDrawerSummary();
      printReceipt(repaymentReceipt);
    } catch (error: unknown) {
      setScanStatus("not-found");
      setScanMessage(error instanceof Error ? error.message : "Зээлийн төлөлт бүртгэхэд алдаа гарлаа");
    } finally {
      setCreditRepaymentSubmitting(false);
    }
  };

  useEffect(() => {
    if (selectedCreditRepayment) return;
    if (!state.cart.some((line) => line.productId.startsWith("credit:"))) return;
    dispatch({ type: "clear-cart" });
  }, [selectedCreditRepayment, state.cart, dispatch]);

  const processScan = async (code: string) => {
    const normalized = code.trim();
    if (!normalized || restockProduct) return;

    setLastScannedCode(normalized);

    let found = productCatalog.findProduct?.(normalized);
    if (!found) {
      setScanMessage("Шинэ бараа бүртгэгдсэн эсэхийг шалгаж байна…");
      try {
        await refreshProducts();
        found = productCatalog.findProduct?.(normalized);
      } catch (error: unknown) {
        setScanMessage(error instanceof Error ? error.message : "Барааны бүртгэлийг шалгаж чадсангүй.");
        setScanStatus("not-found");
        return;
      }
    }

    if (!found) {
      setSearchInput(normalized);
      setScanMessage(`Танай санд бүртгэлгүй код: ${normalized}`);
      setScanStatus("not-found");
      unknownBarcode.open(normalized);
      return;
    }

    const result = addRegisterProduct(found);
    if (!result.ok) {
      if (result.reason !== "payment-active") setRestockProduct(found);
      setScanMessage(`Нөөц хүрэлцэхгүй: ${found.name}`);
      setScanStatus("not-found");
      return;
    }

    setSearchInput("");
    keyBufferRef.current = "";
    lastKeyTsRef.current = 0;
    if (scannerInputRef.current) scannerInputRef.current.value = "";
    setScanMessage(`Амжилттай сагсанд нэмэгдлээ: ${found.name}`);
    setScanStatus("success");
    scannerInputRef.current?.focus();
  };

  const processScanRef = useRef(processScan);
  useLayoutEffect(() => {
    processScanRef.current = processScan;
  });

  useEffect(() => {
    if (!posEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTypingField =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      if (isTypingField || document.querySelector("dialog[open]")) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Shift") return;

      const now = Date.now();
      const diff = now - lastKeyTsRef.current;
      lastKeyTsRef.current = now;

      if (diff > SCAN_GAP_MS) {
        keyBufferRef.current = "";
      }

      if (event.key === "Enter") {
        if (keyBufferRef.current.length > 0) {
          const code = keyBufferRef.current;
          keyBufferRef.current = "";
          lastKeyTsRef.current = 0;
          if (scannerInputRef.current) scannerInputRef.current.value = "";
          void processScanRef.current(code);
        }
        return;
      }

      if (event.key.length === 1) {
        keyBufferRef.current += event.key;
        if (scannerInputRef.current) {
          scannerInputRef.current.value = keyBufferRef.current;
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [posEnabled]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = scannerInputRef.current?.value || keyBufferRef.current;
    keyBufferRef.current = "";
    lastKeyTsRef.current = 0;
    if (scannerInputRef.current) scannerInputRef.current.value = "";
    processScan(code);
  };

  const completePaidSale = (finalReceipt: PosReceipt, finalMessage: string, isCreditSale: boolean, preserveRecovery = false) => {
    restoredCardAutoFinalizeRef.current = false;
    if (!preserveRecovery) {
      try {
        clearQPayCheckoutRecovery(organizationId, registerConfig?.id, clientSaleIdRef.current ?? undefined, true);
        if (registerConfig?.id && clientSaleIdRef.current) clearQPayCheckoutAnchor(organizationId, registerConfig.id, clientSaleIdRef.current);
      }
      catch (error: unknown) { console.warn("Sale recorded; checkout recovery cleanup failed", error); }
    }
    setPendingEbarimtSale(null);
    setCompanyReceipt(false);
    setQpayModal(null);
    setPaymentEntries([]);
    setPaymentFeedback({});
    setLoyalty(initialLoyaltyState);
    setLoyaltyRedeemSession(null);
    setAutoCheckoutActive(false);
    clientSaleIdRef.current = null;
    dispatch({ type: "clear-cart" });
    setView("register");
    setScanStatus("success");
    setScanMessage(finalMessage);
    showSuccessOverlay("Төлбөр амжилттай", finalReceipt);

    setReceiptHistory((items) => [finalReceipt, ...items.filter((item) => item.id !== finalReceipt.id)]);
    setSelectedReceiptId(finalReceipt.id);
    reloadProducts();
    reloadReceiptHistory();
    void reloadCreditSales();
    if (isCreditSale) {
      void reloadCreditBorrowers();
    }
    void refreshCashDrawerSummary();
    printReceipt(finalReceipt);
  };

  const resetEbarimtBuyerDialog = () => {
    setEbarimtBuyerMode("B2C");
    setEbarimtCompanyRegNo("");
    setEbarimtCompanyTin("");
    setEbarimtCompanyName("");
    setEbarimtBuyerError("");
    setEbarimtCompanyLookupLoading(false);
    setEbarimtCompanyLookupUnavailable(false);
    setEbarimtBuyerSubmitting(false);
  };

  const normalizeEbarimtTin = (value: string) => value.replace(/\D/g, "").slice(0, 14);
  const isValidEbarimtTin = (value: string) => /^\d{11,14}$/.test(normalizeEbarimtTin(value));

  const lookupCompanyTinForEbarimt = async () => {
    const regNo = ebarimtCompanyRegNo.replace(/\D/g, "");
    if (!/^\d{7}$/.test(regNo)) {
      setEbarimtBuyerError("Байгууллагын регистр 7 оронтой байх ёстой");
      return;
    }

    setEbarimtCompanyLookupLoading(true);
    setEbarimtCompanyLookupUnavailable(false);
    setEbarimtBuyerError("");
    setEbarimtCompanyTin("");
    setEbarimtCompanyName("");
    try {
      const result = await lookupEbarimtTin(regNo, registerConfig);
      setEbarimtCompanyRegNo(result.regNo);
      setEbarimtCompanyTin(result.tin);
      setEbarimtCompanyName(result.name ?? "");
      return result;
    } catch (error: unknown) {
      setEbarimtCompanyLookupUnavailable(error instanceof EbarimtTinLookupUnavailableError);
      setEbarimtBuyerError(error instanceof Error ? error.message : "Байгууллагын мэдээлэл шалгахад алдаа гарлаа");
    } finally {
      setEbarimtCompanyLookupLoading(false);
    }
  };

  const submitPendingEbarimtSale = async (mode: "B2C" | "B2B" = ebarimtBuyerMode) => {
    const pending = pendingEbarimtSale;
    if (!pending) return;

    setEbarimtBuyerSubmitting(true);
    setEbarimtBuyerError("");

    let finalReceipt = pending.receipt;
    let ebarimtAttempted = false;
    try {
      let buyer: EbarimtBuyer = { type: "B2C" };
      if (mode === "B2B") {
        const normalizedRegNo = ebarimtCompanyRegNo.replace(/\D/g, "");
        const tin = normalizeEbarimtTin(ebarimtCompanyTin);
        if (!isValidEbarimtTin(tin)) {
          throw new Error("Байгууллагын TIN мэдээлэл буруу байна.");
        }
        buyer = {
          type: "B2B",
          tin,
          regNo: normalizedRegNo || undefined,
          name: ebarimtCompanyName || undefined,
        };
      }

      setScanStatus("idle");
      setScanMessage(mode === "B2B" ? "Байгууллагын eBarimt баримт үүсгэж байна..." : "Хувь хүний eBarimt баримт үүсгэж байна...");
      ebarimtAttempted = true;
      const ebarimtPayload = await issueRecoverableEbarimt(organizationId, pending.receipt.id,
        beforeDispatch => issueLocalEbarimtReceipt(pending.receipt, pending.paymentBreakdown, registerConfig, buyer, beforeDispatch), undefined, pending.receipt.receiptNo);
      finalReceipt = { ...pending.receipt, ebarimt: mapEbarimtPayload(ebarimtPayload) };
      try {
        const saved = await attachEbarimtReceipt(pending.receipt.id, ebarimtPayload);
        acknowledgeEbarimtAttachment(organizationId, pending.receipt.id);
        finalReceipt = { ...pending.receipt, ebarimt: saved.ebarimt || finalReceipt.ebarimt };
      } catch (saveError) {
        console.warn("eBarimt receipt created locally but failed to attach to sale", saveError);
      }
      startEbarimtSendDataSync(`sale ${pending.receipt.receiptNo}`);
      const label = mode === "B2B" ? "байгууллагын eBarimt" : "хувь хүний eBarimt";
      const attachmentPending = hasPendingEbarimtIssue(organizationId, pending.receipt.id);
      const preserveRecovery = attachmentPending && !hasDurableEbarimtPayload(organizationId, pending.receipt.id);
      completePaidSale(finalReceipt, `Төлбөр болон ${label} баримт амжилттай.${pending.loyaltyMessage}${attachmentPending ? " Баримтын серверийн хадгалалт хүлээгдэж байна." : ""}`, pending.isCreditSale, preserveRecovery);
      resetEbarimtBuyerDialog();
    } catch (ebarimtError: unknown) {
      const errorMessage = ebarimtError instanceof Error ? ebarimtError.message : "eBarimt баримт үүсгэхэд алдаа гарлаа";
      setEbarimtBuyerError(errorMessage);
      finalReceipt = {
        ...pending.receipt,
        ebarimt: {
          status: "FAILED",
          error: errorMessage,
          syncedAt: new Date().toISOString(),
        },
      };
      if (ebarimtAttempted) {
        await attachEbarimtReceipt(pending.receipt.id, {
          status: "FAILED",
          error: errorMessage,
        }).catch(() => {});
      }
    } finally {
      setEbarimtBuyerSubmitting(false);
    }
  };

  const skipPendingEbarimtSale = () => {
    const pending = pendingEbarimtSale;
    if (!pending) return;
    completePaidSale(pending.receipt, `Төлбөр амжилттай.${pending.loyaltyMessage} eBarimt үүсгээгүй.`, pending.isCreditSale);
    resetEbarimtBuyerDialog();
  };

  const handleCreateDemoSale = async () => {
    if (state.cart.length === 0) return;
    if (registerConfig && shift) {
      try { assertRetailCheckoutContext(registerConfig, shift, organizationId); }
      catch (error: unknown) {
        setScanStatus("not-found");
        const message = error instanceof Error ? error.message : "Касс болон ээлжээ шалгана уу.";
        setScanMessage(`${message} Борлуулалт бүртгэгдээгүй. Төлбөр авсан бол дахин авахгүйгээр кассын тохиргоогоо шалгана уу.`);
        return;
      }
    }


    if (selectedCreditRepayment) {
      await finalizeCreditRepayment();
      return;
    }
    if (!shift?.id) {
      setScanStatus("not-found");
      setScanMessage("Борлуулалт бүртгэхийн өмнө кассын ээлжээ нээнэ үү.");
      setShowShiftPanel(true);
      return;
    }
    if (shiftRegisterMismatch) {
      setScanStatus("not-found");
      setScanMessage(
        `Нээлттэй ээлж ${shift.registerName || "өөр касс"} дээр байна. Тэр касс руу шилжинэ үү.`,
      );
      return;
    }

    const confirmedPayments = paymentEntries.filter((item) => item.status === "confirmed");

    if (!canFinalizeSale) {
      setScanStatus("not-found");
      setScanMessage("Split payment гүйцээгүй байна. Үлдэгдэл төлбөрөө дуусгана уу.");
      return;
    }

    const confirmedTotal = roundMoney(
      confirmedPayments.reduce((sum, item) => sum + item.amount, 0),
    );
    const saleRemaining = Math.max(0, roundMoney(payableTotal - confirmedTotal));

    if (saleRemaining > 0) {
      setScanStatus("not-found");
      setScanMessage("Split payment Ð³Ò¯Ð¹Ñ†ÑÑÐ³Ò¯Ð¹ Ð±Ð°Ð¹Ð½Ð°. Ò®Ð»Ð´ÑÐ³Ð´ÑÐ» Ñ‚Ó©Ð»Ð±Ó©Ñ€Ó©Ó© Ð´ÑƒÑƒÑÐ³Ð°Ð½Ð° ÑƒÑƒ.");
      setScanMessage("Төлбөр бүрэн бүртгэгдээгүй байна. Үлдэгдэл төлбөрөө дуусгана уу.");
      return;
    }

    const paymentBreakdown: SalePaymentLine[] = confirmedPayments.map((item) => ({
      method: item.method,
      amount: item.amount,
      attemptId: item.attemptId,
      transactionId: item.transactionId,
      invoiceId: item.invoiceId,
      credit: item.credit,
      cash: item.cash,
    }));
    if (state.cart[0]?.employeePricing && totals.grandTotal === 0 && paymentBreakdown.length === 0) {
      paymentBreakdown.push({ method: "CASH", amount: 0 });
    }
    const isCreditSale = paymentBreakdown.some((item) => item.method === "CREDIT");
    const finalMethod = paymentBreakdown.length === 1 ? paymentBreakdown[0].method : "MIXED";
    const branchIdForSale = registerConfig?.branchId || "";

    if (!branchIdForSale) {
      setScanStatus("not-found");
      setScanMessage("POS кассын салбар сонгогдоогүй байна. Бэлэн төлбөр дээр ч register/салбар шаардлагатай.");
      return;
    }

    if (!clientSaleIdRef.current) {
      clientSaleIdRef.current = state.cart[0]?.employeePricing?.quoteId ?? `sale-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    }

    try {
      const receipt = await submitSale({
        shiftId: shift?.id ?? "",
        branchId: branchIdForSale,
        registerId: registerConfig?.id,
        organizationId,
        clientSaleId: clientSaleIdRef.current,
        paymentMethod: finalMethod,
        paymentBreakdown,
        loyalty:
          loyalty.mode === "NONE"
            ? { mode: "NONE" }
            : {
                mode: loyalty.mode,
                phone: loyalty.phone,
                redeemPoints: loyalty.mode === "REDEEM" ? appliedLoyaltyRedeem : 0,
                redeemSessionId: loyalty.mode === "REDEEM" ? loyaltyRedeemSession?.id : undefined,
              },
        totalPaid: confirmedTotal,
        remaining: saleRemaining,
        status: "PAID",
        clubMembershipPhone: state.cart[0]?.clubMembership?.phone,
        lines: state.cart.map((line) => ({
          productId: line.productId,
          qty: line.qty,
          unitPrice: line.unitPrice,
          priceType: line.priceType || "UNIT",
          discountAmount: line.discountAmount,
          taxType: line.taxType,
          taxRate: line.taxRate,
          cityTaxRate: line.cityTaxRate,
          classificationCode: line.classificationCode,
          taxProductCode: line.taxProductCode,
          measureUnit: line.measureUnit,
        })),
        note: "POS checkout",
      });

      autoFinalizeRetryCountRef.current = 0;
      if (autoFinalizeRetryTimerRef.current !== null) {
        window.clearTimeout(autoFinalizeRetryTimerRef.current);
        autoFinalizeRetryTimerRef.current = null;
      }

      let finalReceipt = receipt;
      let finalMessage = "Төлбөр амжилттай";
      const loyaltyMessage =
        receipt.loyalty && (receipt.loyalty.earnedPoints > 0 || receipt.loyalty.redeemedPoints > 0)
          ? receipt.loyalty.redeemedPoints > 0
            ? ` M Point -${receipt.loyalty.redeemedPoints.toLocaleString("mn-MN")} хасагдаж, +${receipt.loyalty.earnedPoints.toLocaleString("mn-MN")} орлоо.`
            : ` M Point +${receipt.loyalty.earnedPoints.toLocaleString("mn-MN")} орлоо.`
          : "";

      let preserveRecovery = false;
      const receiptFlow = receipt.ebarimt?.status === "SUCCESS"
        ? "NONE"
        : hasPendingEbarimtIssue(organizationId, receipt.id)
          ? "ISSUE_PERSONAL"
          : receiptAction({ enabled: effectiveEbarimtEnabled, creditSale: isCreditSale, companyReceipt });
      if (receipt.ebarimt?.status === "SUCCESS") acknowledgeEbarimtAttachment(organizationId, receipt.id);
      if (receiptFlow === "ASK_COMPANY") {
        setAutoCheckoutActive(false);
        setPendingEbarimtSale({
          receipt,
          paymentBreakdown,
          loyaltyMessage,
          isCreditSale,
        });
        setEbarimtBuyerMode("B2B");
        setEbarimtCompanyRegNo("");
        setEbarimtCompanyTin("");
        setEbarimtCompanyName("");
        setEbarimtBuyerError("");
        setView("register");
        setScanStatus("success");
        setScanMessage(`Төлбөр амжилттай.${loyaltyMessage} eBarimt баримтын төрлөө сонгоно уу.`);
        showSuccessOverlay("Төлбөр амжилттай", finalReceipt);
        return;
      }

      if (receiptFlow === "ISSUE_PERSONAL") {
        try {
          setScanStatus("idle");
          setScanMessage("eBarimt баримт үүсгэж байна...");
          const issue = (beforeDispatch: () => void | Promise<void>) => issueLocalEbarimtReceipt(receipt, paymentBreakdown, registerConfig, { type: "B2C" }, beforeDispatch);
          const fullQr = paymentBreakdown.length === 1 && paymentBreakdown[0]?.method === "QR" ? paymentBreakdown[0] : null;
          const ebarimtPayload = fullQr?.invoiceId
            ? await issueClaimedQrFiscalReceipt({ organizationId, invoiceId: fullQr.invoiceId, receipt, issue })
            : await issueRecoverableEbarimt(organizationId, receipt.id, issue, undefined, receipt.receiptNo);
          finalReceipt = { ...receipt, ebarimt: mapEbarimtPayload(ebarimtPayload) };
          try {
            const saved = await attachEbarimtReceipt(receipt.id, ebarimtPayload);
            acknowledgeEbarimtAttachment(organizationId, receipt.id);
            finalReceipt = { ...receipt, ebarimt: saved.ebarimt || finalReceipt.ebarimt };
          } catch (saveError) {
            console.warn("eBarimt receipt created locally but failed to attach to sale", saveError);
          }
          startEbarimtSendDataSync(`sale ${receipt.receiptNo}`);
          const attachmentPending = hasPendingEbarimtIssue(organizationId, receipt.id);
          preserveRecovery = attachmentPending && !hasDurableEbarimtPayload(organizationId, receipt.id);
          finalMessage = `Төлбөр болон eBarimt баримт амжилттай.${loyaltyMessage}${attachmentPending ? " Баримтын серверийн хадгалалт хүлээгдэж байна." : ""}`;
        } catch (ebarimtError: unknown) {
          const errorMessage = ebarimtError instanceof Error ? ebarimtError.message : "eBarimt баримт үүсгэхэд алдаа гарлаа";
          finalReceipt = {
            ...receipt,
            ebarimt: {
              status: "FAILED",
              error: errorMessage,
              syncedAt: new Date().toISOString(),
            },
          };
          finalMessage = `Төлбөр амжилттай.${loyaltyMessage} eBarimt: ${errorMessage}`;
          await attachEbarimtReceipt(receipt.id, {
            status: "FAILED",
            error: errorMessage,
          }).catch(() => {});
        }
      } else {
        finalMessage = `Төлбөр амжилттай.${loyaltyMessage}`;
      }

      completePaidSale(finalReceipt, finalMessage, isCreditSale, preserveRecovery);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Гүйлгээ батлах үед алдаа гарлаа.";
      const status = Number(e && typeof e === "object" && "status" in e ? e.status : 0);
      const shouldRetry =
        confirmedPayments.some((payment) => payment.method === "QR" || (payment.method === "CARD" && getEffectiveCardProvider(registerConfig) === "MINU_AGENT")) &&
        (status === 0 || status === 408 || status === 429 || status >= 500) &&
        autoFinalizeRetryCountRef.current < 3;

      if (shouldRetry) {
        autoFinalizeRetryCountRef.current += 1;
        const retryNumber = autoFinalizeRetryCountRef.current;
        const retryDelay = retryNumber * 1500;
        if (autoFinalizeRetryTimerRef.current !== null) {
          window.clearTimeout(autoFinalizeRetryTimerRef.current);
        }
        const retryScope: PaymentCheckoutScope = { organizationId, registerId: registerConfig?.id, clientSaleId: clientSaleIdRef.current };
        autoFinalizeRetryTimerRef.current = window.setTimeout(() => {
          autoFinalizeRetryTimerRef.current = null;
          if (!isCurrentPaymentCheckout(retryScope, { organizationId: qrRecoveryContextRef.current.organizationId,
            registerId: qrRecoveryContextRef.current.registerId, clientSaleId: clientSaleIdRef.current })) return;
          setScanStatus("idle");
          setScanMessage(`Төлбөрийн борлуулалтыг дахин баталгаажуулж байна (${retryNumber}/3)...`);
          setAutoCheckoutActive(true);
        }, retryDelay);
      }
      // Keep cart intact so cashier can adjust qty and retry when stock changed elsewhere.
      setScanStatus("not-found");
      setScanMessage(message.includes("нөөц")
        ? `${message} Тоо ширхэгээ бууруулаад дахин оролдоно уу.`
        : shouldRetry
          ? `${message} Борлуулалтыг автоматаар дахин оролдоно.`
          : message);
    }
  };

  const addPaymentEntry = async (method: PaymentMethod, amount: number, credit?: SaleCreditPaymentMeta, cash?: CashPaymentDetails) => {
    const fiscalBlocker = ebarimtLoyaltyPaymentBlocker({ enabled: effectiveEbarimtEnabled && method !== "CREDIT", redeemedPoints: appliedLoyaltyRedeem });
    if (fiscalBlocker) { setScanStatus("not-found"); setScanMessage(fiscalBlocker); if (method === "CASH") throw new Error(fiscalBlocker); return; }

    if (deferringCheckoutRef.current || qpayCreatingRef.current || cardPaymentRunRef.current || paymentEntries.some(item => item.status === "pending")) {
      setScanMessage("Хүлээгдэж буй төлбөрөө эхлээд баталгаажуулна уу. Дараагийн хэсгийг дараа нь төлнө.");
      return;
    }
    if (method === "CARD") {
      try { assertBrowserPaymentOnline("CARD_PAYMENT_NOT_STARTED"); }
      catch (error: unknown) {
        setScanStatus("not-found"); setScanMessage(PAYMENT_OFFLINE_MESSAGE);
        setPaymentFeedback(previous => ({ ...previous, CARD: { kind: "failed", message: PAYMENT_OFFLINE_MESSAGE } }));
        return;
      }
    }

    if (selectedCreditRepayment && method === "CREDIT") {
      setScanStatus("not-found");
      setScanMessage("Зээлийн төлөлтийг дахин зээлээр хийх боломжгүй.");
      return;
    }

    const safeAmount = roundMoney(Math.max(0, Math.min(amount, remaining)));
    if (safeAmount <= 0) return;
    if (selectedCreditRepayment && Math.round(safeAmount * 100) !== Math.round((selectedCreditRepayment.repaymentAmount ?? selectedCreditRepayment.totalDue) * 100)) {
      setScanStatus("not-found");
      setScanMessage("Сонгосон зээлийн төлөх дүнгээр төлнө үү. Өөр дүн төлөх бол зээлээ дахин сонгоно уу.");
      return;
    }

    try {
      if (await recoverMissingQrBeforeAction()) {
        if (method === "CASH") throw new Error("Өмнөх QR нэхэмжлэлийг сэргээв. Дахин төлбөр авахгүй; төлөвийг шалгана уу.");
        return;
      }
    } catch (error: unknown) {
      setScanStatus("not-found"); setScanMessage(error instanceof Error ? error.message : "Өмнөх QR төлбөрийг шалгаж чадсангүй.");
      if (method === "CASH") throw error;
      return;
    }
    const confirmedCash = normalizeCashPayment(method, safeAmount, cash);
    clearPaymentFeedback(method);

    if (method === "CARD") {
      const pendingId = `CARD-${Date.now()}`;
      const cardRun: CardPaymentRun = {
        pendingId,
        abortController: new AbortController(),
        cancelled: false,
        authorizationStarted: false,
      };
      cardPaymentRunRef.current = cardRun;
      setPaymentEntries((prev) => [
        ...prev,
        {
          id: pendingId,
          method,
          amount: safeAmount,
          status: "pending",
        },
      ]);

      setMinuCancellationRequested(false);
      setPgwCancellationMessage("");
      setCardWaitDeadline(null);
      setIsCardProcessing(true);
      startProgressTicker("Карт уншуулна уу");
      const isCardRunCancelled = () => cardRun.cancelled || cardPaymentRunRef.current !== cardRun;
      let createdAttemptId: string | undefined;
      let authorizationAccepted = false;

      try {
        assertBrowserPaymentOnline("CARD_PAYMENT_NOT_STARTED");
        const freshRegisterConfig = registerConfig?.id
          ? await fetchRegisterConfig(registerConfig.id, AbortSignal.any([cardRun.abortController.signal, AbortSignal.timeout(10_000)]))
          : registerConfig;

        if (isCardRunCancelled()) return;

        if (!freshRegisterConfig) {
          throw new Error("POS register тохиргоо олдсонгүй");
        }

        setRegisterConfig(freshRegisterConfig);

        const effectiveCardProvider = validateCardRegisterConfig(freshRegisterConfig);
        const cardFlowVersion = freshRegisterConfig.cardFlowVersion;
        const terminalId = freshRegisterConfig.cardTerminalId ?? "terminal-1";
        cardRun.provider = effectiveCardProvider;
        cardRun.terminalId = terminalId;

        const useClientBridge =
          effectiveCardProvider === "ANDROID_PGW" &&
          Boolean(freshRegisterConfig.terminalBridgeUrl);
        const shouldSendBridgeUrl =
          Boolean(effectiveCardProvider) &&
          Boolean(freshRegisterConfig.terminalBridgeUrl) &&
          effectiveCardProvider !== "MINU_AGENT" &&
          effectiveCardProvider !== "PUSH_ECR";

        await preflightCardPayment({ provider: effectiveCardProvider, bridgeUrl: freshRegisterConfig.terminalBridgeUrl, signal: cardRun.abortController.signal });
        if (isCardRunCancelled()) return;

        // Persist both automatic and manual card identities before dispatch so a
        // lost response is recovered instead of recording the payment twice.
        {
          const attemptId = paymentRequestId();
          const clientSaleId = clientSaleIdRef.current || state.cart[0]?.employeePricing?.quoteId || paymentRequestId();
          const recoverableEntries: CheckoutPaymentEntry[] = [
            ...paymentEntries,
            {
              id: pendingId,
              method,
              amount: safeAmount,
              status: "pending",
              attemptId,
            },
          ];
          // A React effect may run after the authorization request reaches the bank.
          // If durable storage fails, stop here before dispatching any payment.
          if (selectedCreditRepayment) creditRepaymentShiftId.current ??= shift?.id ?? null;
          await claimQPayCheckoutRecovery(organizationId, {
            registerId: freshRegisterConfig.id,
            cart: state.cart,
            clientSaleId,
            paymentEntries: recoverableEntries,
            qpayModal,
            loyalty,
            loyaltyRedeemSession,
            creditRepayment: selectedCreditRepayment && creditRepaymentRequestId.current ? { credit: selectedCreditRepayment, requestId: creditRepaymentRequestId.current, shiftId: creditRepaymentShiftId.current ?? undefined } : undefined,
          });
          clientSaleIdRef.current = clientSaleId;
          createdAttemptId = attemptId;
          setPaymentEntries(recoverableEntries);
        }
        assertBrowserPaymentOnline("CARD_PAYMENT_NOT_STARTED");
        cardRun.authorizationStarted = true;
        const minuWaitDeadline = effectiveCardProvider === "MINU_AGENT" ? Date.now() + MINU_CARD_WAIT_MS : null;
        setCardWaitDeadline(minuWaitDeadline);
        const authorize = (signal: AbortSignal) => createCardAttempt({
          cardFlowVersion,
          signal,
          attemptId: createdAttemptId,
          amount: safeAmount,
          terminalId,
          bridgeUrl: shouldSendBridgeUrl ? freshRegisterConfig.terminalBridgeUrl! : undefined,
          registerId: freshRegisterConfig.id,
          organizationId,
          clientBridge: useClientBridge,
          ...((effectiveCardProvider === "MINU_AGENT" || useClientBridge) && !selectedCreditRepayment ? { checkout: {
            clientSaleId: clientSaleIdRef.current!, branchId: freshRegisterConfig.branchId,
            shiftId: shift?.id ?? "", lines: state.cart.map(line => ({ productId: line.productId, qty: line.qty,
              unitPrice: line.unitPrice, priceType: line.priceType, discountAmount: line.discountAmount, taxRate: line.taxRate })),
          } } : {}),
        });
        const attempt = minuWaitDeadline === null
          ? await authorize(cardRun.abortController.signal)
          : await withCardPaymentDeadline(authorize, minuWaitDeadline, cardRun.abortController.signal);
        authorizationAccepted = true;

        if (isCardRunCancelled()) return;

        createdAttemptId = attempt.attemptId;
        cardRun.attemptId = attempt.attemptId;
        setPaymentEntries(previous => previous.map(entry => entry.id === pendingId ? { ...entry, attemptId: attempt.attemptId } : entry));
        let approvedAttempt = attempt;
        if (useClientBridge && attempt.status === "PENDING") {
          approvedAttempt = await waitForClientBridgePayment({
            attempt,
            signal: cardRun.abortController.signal,
            getStatus: getCardAttemptStatus,
            charge: async () => {
              try {
                const bridgeResult = await chargeClientBridge({
                  bridgeUrl: freshRegisterConfig.terminalBridgeUrl!,
                  attemptId: attempt.attemptId,
                  requestSignature: attempt.bridgeRequestSignature,
                  amount: safeAmount,
                  terminalId,
                  signal: cardRun.abortController.signal,
                });
                if (cardRun.abortController.signal.aborted) throw new DOMException("Aborted", "AbortError");
                return await submitClientBridgeResult({
                  cardFlowVersion,
                  attemptId: attempt.attemptId,
                  result: bridgeResult,
                });
              } catch (bridgeError: unknown) {
                if (cardRun.abortController.signal.aborted) throw bridgeError;
                const failure = clientBridgeFailureResult(bridgeError);
                return await submitClientBridgeResult({
                  cardFlowVersion,
                  attemptId: attempt.attemptId,
                  result: failure,
                }).catch(() => ({
                  ...attempt,
                  status: "FAILED" as const,
                  message: "Төлбөрийн бүртгэлийн холболт тасарсан. Төлөвийг дахин шалгана уу.",
                }));
              }
            },
          });
        } else if (minuWaitDeadline !== null) {
          approvedAttempt = await waitForMinuCardPayment({
            attempt, deadline: minuWaitDeadline, signal: cardRun.abortController.signal,
            getStatus: getCardAttemptStatus,
          });
        } else {
          const isLongRunningTerminal = terminalNeedsWaitingOverlay(effectiveCardProvider);
          const maxPolls = isLongRunningTerminal ? 150 : 8; // 150x800ms=120s for terminal-side card flows
          const deadline = Date.now() + 90_000;
          for (let i = 0; i < maxPolls && Date.now() < deadline; i += 1) {
            if (isCardRunCancelled()) return;
            if (approvedAttempt.status === "APPROVED") break;
            if (approvedAttempt.status === "DECLINED" || approvedAttempt.status === "FAILED") break;
            await new Promise((resolve) => setTimeout(resolve, 800));
            if (isCardRunCancelled()) return;
            approvedAttempt = await getCardAttemptStatus(attempt.attemptId, AbortSignal.timeout(12_000));
          }
        }

        if (isCardRunCancelled()) return;

        if (approvedAttempt.status !== "APPROVED") {
          clearProgressTicker();
          const uncertain = cardPaymentOutcome(approvedAttempt.status, approvedAttempt.message) === "pending";
          const message = uncertain
            ? approvedAttempt.message || "Төлбөрийн төлөвийг автоматаар шалгаж байна. Төлсөн бол дахин карт уншуулахгүй хүлээнэ үү."
            : cardPaymentFailureMessage(approvedAttempt.message);
          if (!uncertain) setPaymentEntries((prev) => prev.filter((item) => item.id !== pendingId));
          setPaymentFeedback(previous => ({ ...previous, CARD: { kind: uncertain ? "unknown" : "failed", message } }));
          setAutoCheckoutActive(false);
          setScanStatus("not-found");
          setScanMessage(message);
          return;
        }

        setPaymentEntries((prev) =>
          prev.map((item) =>
            item.id === pendingId
              ? {
                  ...item,
                  status: "confirmed",
                  attemptId: approvedAttempt.attemptId,
                  transactionId: approvedAttempt.transactionId,
                }
              : item,
          ),
        );
        const completesBalance = canAutoCompletePayment({ status: "confirmed", amount: safeAmount, remaining, loyaltyReady: effectiveCardProvider === "MINU_AGENT" || loyaltyReady });
        if (completesBalance) setView("checkout");
        setAutoCheckoutActive(completesBalance);
        clearProgressTicker();
        setScanStatus("success");
        setScanMessage(completesBalance ? "Картын төлбөр баталгаажлаа. Борлуулалтыг бүртгэж байна…" : "Картын хэсэгчилсэн төлбөр хүлээн авлаа. Үлдэгдэл төлбөрөө сонгоно уу.");

      } catch (error: unknown) {
        if (isCardRunCancelled()) return;
        clearProgressTicker();
        const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
        const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
        const knownFailure = cardRequestFailureIsDefinitive({ hasAttemptId: Boolean(createdAttemptId), authorizationAccepted, httpStatus: status, code });
        const beforeDispatchConnectionFailure = !cardRun.authorizationStarted && (error instanceof TypeError || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)));
        const message = beforeDispatchConnectionFailure
          ? typeof navigator !== "undefined" && navigator.onLine === false
            ? PAYMENT_OFFLINE_MESSAGE
            : "Кассын API-тай холбогдож чадсангүй. Серверийн холболтоо шалгаад дахин оролдоно уу. Төлбөр эхлээгүй."
          : error instanceof Error ? error.message : "Картын терминалын холболтын алдаа гарлаа";
        if (knownFailure) setPaymentEntries((prev) => prev.filter((item) => item.id !== pendingId));
        setPaymentFeedback(previous => ({ ...previous, CARD: { kind: knownFailure ? "failed" : "unknown", message: knownFailure ? message : `${message} Төлбөрийн төлөв тодорхойгүй тул дахин карт уншуулахгүй. Төлөвөө шалгана уу.` } }));
        setAutoCheckoutActive(false);
        setScanStatus("not-found");
        setScanMessage(message);
      } finally {
        if (cardPaymentRunRef.current === cardRun) {
          cardPaymentRunRef.current = null;
          setCardWaitDeadline(null);
          setIsCardProcessing(false);
          setIsCancellingCard(false);
        }
      }

      return;
    }

    if (selectedCreditRepayment) creditRepaymentShiftId.current ??= shift?.id ?? null;
    setPaymentEntries((prev) => [
      ...prev,
      {
        id: `${method}-${Date.now()}`,
        method,
        amount: safeAmount,
        status: "confirmed",
        credit,
        cash: confirmedCash,
      },
    ]);
  };

  const qrServerRecoveryInFlightRef = useRef(false);
  const buildQrCheckoutScope = (clientSaleId: string): QPayCheckoutScope => ({
    clientSaleId, branchId: registerConfig?.branchId || "", shiftId: shift?.id || "",
    lines: state.cart.map(line => ({ productId: line.productId, qty: line.qty, unitPrice: line.unitPrice, priceType: line.priceType, discountAmount: line.discountAmount })),
  });
  const recoverServerQPay = useEventCallback(async (scope: QPayCheckoutScope, existing: CheckoutPaymentEntry[], signal?: AbortSignal): Promise<boolean> => {
    if (!registerConfig?.id) throw new Error("QR төлбөр сэргээхийн өмнө кассаа сонгоно уу.");
    const registerId = registerConfig.id;
    const response = await getQPayCheckoutRecovery(registerId, scope.clientSaleId, signal);
    const current = qrRecoveryContextRef.current;
    if (signal?.aborted || current.organizationId !== organizationId || current.registerId !== registerId || clientSaleIdRef.current !== scope.clientSaleId ||
        qpayCheckoutFingerprint(scope) !== qpayCheckoutFingerprint({ clientSaleId: scope.clientSaleId, branchId: current.branchId || "", shiftId: current.shiftId || "", lines: current.cart })) return true;
    const recovery = planQPayServerRecovery(scope, response.invoices, existing);
    if (recovery.invoices.length === 0 || recovery.invoices.every(invoice => invoice.status === "PAID" && existing.some(entry => entry.method === "QR" && entry.invoiceId === invoice.invoiceId && entry.status === "confirmed"))) return false;
    const pending = recovery.invoices.find(invoice => invoice.status === "PENDING" && invoice.qrText && Date.parse(invoice.expiresAt) > Date.now());
    const modal = pending ? { open: true, invoiceId: pending.invoiceId, amount: pending.amount, qrText: pending.qrText, qrImage: pending.qrImage || "", expiresAt: pending.expiresAt } : null;
    saveQPayCheckoutRecovery(organizationId, { registerId, cart: state.cart, clientSaleId: scope.clientSaleId, paymentEntries: recovery.entries, qpayModal: modal, loyalty, loyaltyRedeemSession });
    saveQPayCheckoutAnchor(organizationId, registerId, scope);
    setPaymentEntries(recovery.entries);
    setQpayModal(modal);
    setPaymentMethod("QR");
    setView("checkout");
    restoredCardAutoFinalizeRef.current = recovery.entries.some(entry => entry.method === "QR" && entry.status === "confirmed");
    setScanStatus("idle");
    setScanMessage("Өмнөх QR нэхэмжлэлийг сэргээв. Дахин төлбөр үүсгээгүй. Төлөв шалгах эсвэл банкны цуцлалтыг дахин шалгана уу.");
    return true;
  });

  const recoverMissingQrBeforeAction = async (): Promise<boolean> => {
    if (selectedCreditRepayment || !registerConfig?.id || !shift?.id || !state.cart.length || paymentEntries.some(entry => entry.method === "QR")) return false;
    const basket = { branchId: registerConfig.branchId || "", shiftId: shift.id, lines: state.cart };
    const saved = loadQPayCheckoutAnchor(organizationId, registerConfig.id, basket);
    const clientSaleId = clientSaleIdRef.current || saved?.clientSaleId;
    if (!clientSaleId) return false;
    if (qrServerRecoveryInFlightRef.current) throw new Error("Өмнөх QR нэхэмжлэлийн төлөвийг шалгаж байна. Түр хүлээнэ үү.");
    clientSaleIdRef.current = clientSaleId;
    qrServerRecoveryInFlightRef.current = true;
    try {
      const scope = { ...basket, clientSaleId };
      const recovered = await recoverServerQPay(scope, paymentEntries);
      if (!recovered) {
        qrCheckedEmptyScopeRef.current = qpayCheckoutFingerprint(scope);
        clearQPayCheckoutAnchor(organizationId, registerConfig.id, clientSaleId);
      }
      return recovered;
    } finally { qrServerRecoveryInFlightRef.current = false; }
  };

  useEffect(() => {
    if (!organizationId || !registerConfig?.id || !shift?.id || checkoutRecoveryScope !== recoveryScope || !state.cart.length || paymentEntries.length > 0) return;
    const controller = new AbortController();
    void (async () => {
      if (qrServerRecoveryInFlightRef.current) return;
      qrServerRecoveryInFlightRef.current = true;
      try {
        const basket = { branchId: registerConfig.branchId || "", shiftId: shift.id, lines: state.cart };
        const anchor = loadQPayCheckoutAnchor(organizationId, registerConfig.id, basket);
        const clientSaleId = clientSaleIdRef.current || anchor?.clientSaleId;
        if (!clientSaleId) return;
        clientSaleIdRef.current = clientSaleId;
        await recoverServerQPay({ ...basket, clientSaleId }, [], controller.signal);
      } catch (error: unknown) {
        if (!controller.signal.aborted) { setScanStatus("not-found"); setScanMessage(error instanceof Error ? error.message : "Өмнөх QR төлбөрийг шалгаж чадсангүй. Дахин төлөхгүй."); }
      } finally { qrServerRecoveryInFlightRef.current = false; }
    })();
    return () => controller.abort();
  }, [organizationId, registerConfig?.id, shift?.id, checkoutRecoveryScope, recoveryScope, state.cart, paymentEntries.length, recoverServerQPay]);

  const qpayCreatingRef = useRef(false);
  const [qpayCreating, setQpayCreating] = useState(false);
  const requestQPay = async (amount: number) => {
    const fiscalPaymentBlocker = ebarimtLoyaltyPaymentBlocker({ enabled: effectiveEbarimtEnabled, redeemedPoints: loyalty.mode === "REDEEM" ? appliedLoyaltyRedeem : 0 });
    if (fiscalPaymentBlocker) {
      setScanStatus("not-found");
      setScanMessage(fiscalPaymentBlocker);
      return;
    }

    if (qpayCreatingRef.current || cardPaymentRunRef.current || paymentEntries.some(item => item.status === "pending")) return;
    const safeAmount = roundMoney(Math.max(0, Math.min(amount, remaining)));
    if (safeAmount <= 0) return;
    if (selectedCreditRepayment && Math.round(safeAmount * 100) !== Math.round((selectedCreditRepayment.repaymentAmount ?? selectedCreditRepayment.totalDue) * 100)) {
      setScanStatus("not-found");
      setScanMessage("Сонгосон зээлийн төлөх дүнгээр төлнө үү. Өөр дүн төлөх бол зээлээ дахин сонгоно уу.");
      return;
    }

    clearPaymentFeedback("QR");
    qpayCreatingRef.current = true;
    setQpayCreating(true);
    const requestId = crypto.randomUUID();
    const basket = { branchId: registerConfig?.branchId || "", shiftId: shift?.id || "", lines: state.cart };
    let checkoutScope: QPayCheckoutScope;
    try {
      if (!registerConfig?.id) throw new Error("QR төлбөр эхлүүлэхийн өмнө кассаа сонгоно уу.");
      const anchor = selectedCreditRepayment ? null : loadQPayCheckoutAnchor(organizationId, registerConfig.id, basket);
      clientSaleIdRef.current ||= anchor?.clientSaleId || state.cart[0]?.employeePricing?.quoteId || crypto.randomUUID();
      checkoutScope = buildQrCheckoutScope(clientSaleIdRef.current);
      if (!selectedCreditRepayment && await recoverServerQPay(checkoutScope, paymentEntries)) return;
      if (!selectedCreditRepayment) saveQPayCheckoutAnchor(organizationId, registerConfig.id, checkoutScope);
    } catch (error: unknown) {
      setScanStatus("not-found");
      setScanMessage(error instanceof Error ? error.message : "Өмнөх QR нэхэмжлэлээ шалгаж чадсангүй. Шинэ төлбөр эхлээгүй.");
      return;
    } finally { qpayCreatingRef.current = false; setQpayCreating(false); }
    qrCheckedEmptyScopeRef.current = null;
    qpayCreatingRef.current = true;
    setQpayCreating(true);
    const pendingEntry: CheckoutPaymentEntry = { id: requestId, invoiceId: requestId, method: "QR", amount: safeAmount, status: "pending" };
    const pendingEntries = [...paymentEntries, pendingEntry];

    try {
      if (selectedCreditRepayment) creditRepaymentShiftId.current ??= shift?.id ?? null;
      await claimQPayCheckoutRecovery(organizationId, { registerId: registerConfig?.id, cart: state.cart, clientSaleId: clientSaleIdRef.current, paymentEntries: pendingEntries, qpayModal: null, loyalty, loyaltyRedeemSession, creditRepayment: selectedCreditRepayment && creditRepaymentRequestId.current ? { credit: selectedCreditRepayment, requestId: creditRepaymentRequestId.current, shiftId: creditRepaymentShiftId.current ?? undefined } : undefined });
      setPaymentEntries(pendingEntries);
      startProgressTicker("QR бэлтгэж байна…");
      const invoice = await createQPayInvoice({
        requestId,
        amount: safeAmount,
        registerId: registerConfig?.id,
        organizationId,
        ...(!selectedCreditRepayment ? { checkout: {
          autoFinalizeEligible: !state.cart[0]?.clubMembership && canFinalizeQrWithoutBrowser({ amount: safeAmount,
            basketTotal: totals.grandTotal, priorPaymentCount: paymentEntries.length,
            loyaltyMode: loyalty.mode, companyReceipt,
            creditRepayment: Boolean(selectedCreditRepayment) }),
          clientSaleId: clientSaleIdRef.current,
          branchId: registerConfig?.branchId ?? "",
          shiftId: shift?.id ?? "",
          lines: state.cart.map(line => ({ productId: line.productId, qty: line.qty,
            unitPrice: line.unitPrice, priceType: line.priceType, discountAmount: line.discountAmount, taxRate: line.taxRate })),
        } } : {}),
      });
      if (!clientSaleIdRef.current) {
        clientSaleIdRef.current = state.cart[0]?.employeePricing?.quoteId ?? `sale-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
      }
      const modalPayload: QPayModalPayload = {
        open: true,
        invoiceId: invoice.invoiceId,
        amount: invoice.amount,
        qrText: invoice.qrText,
        qrImage: invoice.qrImage,
        expiresAt: invoice.expiresAt,
      };
      const qpayEntry: CheckoutPaymentEntry = {
        id: invoice.invoiceId,
        method: "QR",
        amount: invoice.amount,
        status: "pending",
        invoiceId: invoice.invoiceId,
      };
      clearProgressTicker();
      setQpayModal(modalPayload);
      setPaymentEntries(prev => reconcilePaymentEntry(prev, requestId, qpayEntry));
      setScanStatus("idle");
      setScanMessage("QR төлбөрийн нэхэмжлэл үүслээ. Баталгаажилт хүлээж байна");
    } catch (error) {
      console.warn("QPay invoice create failed", error);
      clearProgressTicker();
      setAutoCheckoutActive(false);
      setScanStatus("not-found");
      const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
      if (status === 409 && clientSaleIdRef.current && !selectedCreditRepayment) {
        try {
          if (await recoverServerQPay(checkoutScope, paymentEntries)) return;
        } catch (recoveryError: unknown) {
          setScanMessage(recoveryError instanceof Error ? recoveryError.message : "Өмнөх QR нэхэмжлэлийн төлөв тодорхойгүй. Дахин төлбөр үүсгэхгүй.");
          return;
        }
      }
      if (isDefinitiveQPayCreationFailure(error)) {
        try {
          if (registerConfig?.id && clientSaleIdRef.current) {
            acknowledgeUnstartedQPayRecovery(organizationId, registerConfig.id, clientSaleIdRef.current, requestId, error);
            if (!paymentEntries.some(entry => entry.method === "QR")) clearQPayCheckoutAnchor(organizationId, registerConfig.id, clientSaleIdRef.current);
          }
        } catch (storageError: unknown) {
          setScanMessage(storageError instanceof Error ? storageError.message : "QR хүсэлт эхлээгүй ч сэргээх мэдээллийг цэвэрлэж чадсангүй. Мэдээллийг хэвээр үлдээлээ.");
          return;
        }
        setPaymentEntries(prev => prev.filter(item => item.id !== requestId));
        setPaymentFeedback(previous => ({ ...previous, QR: { kind: "failed", message: error instanceof Error ? error.message : "QR нэхэмжлэл үүсээгүй. Тохиргоогоо шалгана уу." } }));
      } else {
        setPaymentFeedback(previous => ({ ...previous, QR: { kind: "unknown", message: "QR хүсэлтийн хариу тодорхойгүй байна. Төлсөн бол дахин төлөхгүй, төлөвөө шалгана уу." } }));
      }
      setScanMessage(status >= 400 && status < 500
        ? (error instanceof Error ? error.message : "QR хүсэлт зөвшөөрөгдсөнгүй")
        : "QR хүсэлтийн хариу тодорхойгүй байна. Ижил нэхэмжлэлийн төлөвийг шалгаж байна; дахин төлөхгүй хүлээнэ үү.");
    } finally {
      qpayCreatingRef.current = false;
      setQpayCreating(false);
    }
  };

  const currentPaymentCheckoutScope = (): PaymentCheckoutScope => ({
    organizationId: qrRecoveryContextRef.current.organizationId,
    registerId: qrRecoveryContextRef.current.registerId,
    clientSaleId: clientSaleIdRef.current,
  });
  const applyObservedQPayPaid = useEventCallback((expected: PaymentCheckoutScope, invoiceId: string,
    invoice: { invoiceId: string; status: string; amount: number }): boolean => {
    const verified = verifiedQPayObservation({ expected, current: currentPaymentCheckoutScope(),
      invoiceId, invoice, entries: paymentEntries });
    if (!verified) return false;
    restoredCardAutoFinalizeRef.current = true;
    clearPaymentFeedback("QR");
    setPaymentEntries(current => current.map(item => item.id === verified.entryId && item.method === "QR"
      ? { ...item, status: "confirmed", invoiceId } : item));
    const completesBalance = canAutoCompletePayment({ status: "confirmed", amount: verified.amount, remaining, loyaltyReady });
    setAutoCheckoutActive(completesBalance);
    setQpayModal(current => current?.invoiceId === invoiceId ? null : current);
    clearProgressTicker();
    setScanStatus("success");
    setScanMessage(completesBalance ? "QR төлбөр баталгаажлаа. Борлуулалтыг бүртгэж байна…"
      : "QR хэсэгчилсэн төлбөр баталгаажлаа. Үлдэгдлийг карт, QR эсвэл бэлнээр төлнө үү.");
    return true;
  });

  const applyObservedQPayCancelled = useEventCallback((expected: PaymentCheckoutScope, invoiceId: string,
    invoice: { invoiceId: string; status: string; amount: number; providerCancellationConfirmed?: boolean }): boolean => {
    const verified = verifiedQPayCancellation({ expected, current: currentPaymentCheckoutScope(), invoiceId, invoice, entries: paymentEntries });
    if (!verified || !registerConfig?.id || !clientSaleIdRef.current) return false;
    acknowledgeCancelledQPayRecovery(organizationId, registerConfig.id, clientSaleIdRef.current, invoiceId, invoice);
    if (!paymentEntries.some(entry => entry.method === "QR" && entry.invoiceId !== invoiceId)) {
      clearQPayCheckoutAnchor(organizationId, registerConfig.id, clientSaleIdRef.current);
    }
    setPaymentEntries(current => current.filter(item => item.id !== verified.entryId || item.status === "confirmed"));
    setQpayModal(current => current?.invoiceId === invoiceId ? null : current);
    setAutoCheckoutActive(false);
    clearProgressTicker();
    setScanStatus("idle");
    setScanMessage("QR цуцлалтыг банк баталгаажууллаа. Энэ хүсэлтийн шалгалт зогслоо. Төлбөрийн хэлбэрээ сонгоно уу.");
    return true;
  });

  const markQPayPaid = (id: string) => {
    if (qpayCreatingRef.current) return;
    const expected = currentPaymentCheckoutScope();
    clearPaymentFeedback("QR");
    void (async () => {
      try {
        const invoice = await getQPayInvoiceStatus(id);
        if (!isCurrentPaymentCheckout(expected, currentPaymentCheckoutScope())) return;
        if (applyObservedQPayCancelled(expected, id, invoice)) return;
        if (invoice.status !== "PAID") {
          setScanStatus("idle");
          setScanMessage(invoice.recoveryMessage || "Төлбөр хараахан баталгаажаагүй байна. Төлсөн бол дахин төлөхгүй хүлээнэ үү.");
          return;
        }
        applyObservedQPayPaid(expected, id, invoice);
      } catch (error: unknown) {
        if (!isCurrentPaymentCheckout(expected, currentPaymentCheckoutScope())) return;
        const timedOut = error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
        const message = timedOut ? QR_WAIT_TIMEOUT_MESSAGE
          : error instanceof Error ? error.message : "Банкнаас төлөв авч чадсангүй. Дахин төлөхгүйгээр “Төлөв шалгах” дарна уу.";
        setPaymentFeedback(previous => ({ ...previous, QR: { kind: "unknown", message } }));
        setScanStatus("not-found");
        setScanMessage(message);
      }
    })();
  };

  const checkCardPayment = async (id: string, signal?: AbortSignal, observed?: CardAttempt): Promise<boolean> => {
    const entry = paymentEntries.find(item => item.id === id && item.method === "CARD" && item.status === "pending");
    if (!entry?.attemptId) return true;
    if (cardStatusChecksRef.current.has(id) || deferringCheckoutRef.current) return false;
    const originalSaleId = clientSaleIdRef.current;
    cardStatusChecksRef.current.add(id);
    clearPaymentFeedback("CARD");
    try {
      const attempt = observed?.attemptId === entry.attemptId ? observed : await getCardAttemptStatus(entry.attemptId, signal);
      if (signal?.aborted || deferringCheckoutRef.current || originalSaleId !== clientSaleIdRef.current) return false;
      setMissingCardAttemptIds(previous => previous.includes(entry.attemptId!) ? previous.filter(attemptId => attemptId !== entry.attemptId) : previous);
      const outcome = cardPaymentOutcome(attempt.status, attempt.message);
      if (outcome === "confirmed") {
        clearPaymentFeedback("CARD");
        setPaymentEntries(previous => previous.map(item => item.id === id ? { ...item, status: "confirmed", transactionId: attempt.transactionId } : item));
        const completesBalance = canAutoCompletePayment({ status: "confirmed", amount: entry.amount, remaining, loyaltyReady: getEffectiveCardProvider(registerConfig) === "MINU_AGENT" || loyaltyReady });
        // The cashier may have returned to the register while Minu was pending.
        // Finalization runs in checkout, so resume that view when payment arrives.
        if (completesBalance) setView("checkout");
        setAutoCheckoutActive(completesBalance);
        setScanStatus("success");
        setScanMessage(entry.amount === remaining ? "Картын төлбөр баталгаажлаа. Борлуулалтыг бүртгэж байна…" : "Картын хэсэгчилсэн төлбөр баталгаажлаа. Үлдэгдлээ төлнө үү.");
      } else if (outcome === "failed") {
        const message = cardPaymentFailureMessage(attempt.message);
        setPaymentEntries(previous => previous.filter(item => item.id !== id));
        setPaymentFeedback(previous => ({ ...previous, CARD: { kind: "failed", message } }));
        setAutoCheckoutActive(false);
        setScanStatus("not-found");
        setScanMessage(message);
      } else {
        setPaymentFeedback(previous => ({ ...previous, CARD: { kind: "unknown", message: "Банкны төлөвийг автоматаар шалгаж байна. Төлсөн бол дахин карт уншуулахгүй хүлээнэ үү." } }));
      }
      return outcome !== "pending";
    } catch (error: unknown) {
      if (!signal?.aborted && error instanceof PosApiError && error.status === 404) {
        setMissingCardAttemptIds(previous => previous.includes(entry.attemptId!) ? previous : [...previous, entry.attemptId!]);
        const message = "Картын хүсэлтийн дугаар серверт олдсонгүй. Сагс цэвэрлэх товчоор мэдээллээ тусад нь хадгалж кассаа чөлөөлж болно. Төлсөн бол дахин төлөхгүй, тулгаж шалгуулна уу.";
        setPaymentFeedback(previous => ({ ...previous, CARD: { kind: "unknown", message } }));
        setScanStatus("not-found");
        setScanMessage(message);
        return true;
      }
      if (!signal?.aborted) {
        setPaymentFeedback(previous => ({ ...previous, CARD: { kind: "unknown", message: "Холболт сэргэхэд картын төлөвийг автоматаар дахин шалгана. Төлсөн бол дахин төлөхгүй." } }));
      }
      return false;
    } finally { cardStatusChecksRef.current.delete(id); }
  };


  const paymentRemovalRef = useRef(new Set<string>());
  const removePaymentEntry = async (id: string) => {
    const target = paymentEntries.find(item => item.id === id);
    if (!target || paymentRemovalRef.current.has(id)) return;
    if (target.method === "QR" && canDeferPendingQrCheckout(paymentEntries, Boolean(selectedCreditRepayment))) {
      await deferCurrentPendingQrCheckout();
      return;
    }
    if (target.method === "CARD" && target.status === "pending" && target.attemptId) {
      setScanMessage("Картын төлбөрийн эцсийн төлөв тодорхойгүй тул устгах боломжгүй. Терминалын төлөвийг шалгана уу.");
      return;
    }
    if ((target.method === "QR" || target.method === "CARD") && target.status === "confirmed") {
      setScanStatus("not-found");
      setScanMessage("Банкны төлбөрийг шууд устгах боломжгүй. Төлбөрийн төлөвийг тулгаж шалгана уу.");
      return;
    }
    const missingQrScope = currentPaymentCheckoutScope();
    let missingQrId: string | null;
    try {
      missingQrId = await resolveMissingQrCancellationTarget(paymentEntries, qpayModal, qpayCreatingRef.current,
        invoiceId => getQPayInvoiceStatus(invoiceId, undefined, false));
      if (!isCurrentPaymentCheckout(missingQrScope, currentPaymentCheckoutScope())) return;
    } catch (error: unknown) {
      setScanStatus("not-found");
      setScanMessage(error instanceof Error ? error.message : "QR хүсэлтийн мэдээллийг авч чадсангүй. Дахин оролдоно уу.");
      return;
    }
    if (missingQrId === target.invoiceId) {
      await cancelCheckoutAndClearCart();
      return;
    }
    const cancellationScope = currentPaymentCheckoutScope();
    paymentRemovalRef.current.add(id);
    try {
      if (target.method === "QR" && target.invoiceId) {
        const cancellation = await cancelQPayInvoice(target.invoiceId, true);
        if (!isCurrentPaymentCheckout(cancellationScope, currentPaymentCheckoutScope())) return;
        if (!isQPayCancellationConfirmed(cancellation)) throw new Error("QR цуцлалтыг банк баталгаажуулаагүй. Нэхэмжлэлийг хэвээр үлдээлээ.");
        if (registerConfig?.id && clientSaleIdRef.current) {
          acknowledgeCancelledQPayRecovery(organizationId, registerConfig.id, clientSaleIdRef.current, target.invoiceId, cancellation);
          if (!paymentEntries.some(entry => entry.method === "QR" && entry.id !== target.id)) clearQPayCheckoutAnchor(organizationId, registerConfig.id, clientSaleIdRef.current);
        }
      }
      setPaymentEntries(prev => prev.filter(item => item.id !== id));
      if (target.invoiceId === qpayModal?.invoiceId) setQpayModal(null);
      setScanStatus("idle");
      setScanMessage("Төлөгдөөгүй нэхэмжлэл цуцлагдлаа. Төлбөрийн хэлбэрээ сонгоно уу.");
    } catch (error: unknown) {
      if (!isCurrentPaymentCheckout(cancellationScope, currentPaymentCheckoutScope())) return;
      setScanStatus("not-found");
      const message = error instanceof Error ? error.message.replace(/\s*\(HTTP \d+\)$/, "") : "QR цуцлалтыг баталгаажуулж чадсангүй.";
      const canDefer = canDeferPendingQrCheckout(paymentEntries, Boolean(selectedCreditRepayment));
      setScanMessage(`${message} Хүсэлт хэвээр хадгалагдсан. Төлсөн бол дахин төлөхгүй. ${canDefer
        ? "«Захиалгыг орхиод шинээр эхлүүлэх» товчоор кассаа чөлөөлж болно."
        : "«Төлөв шалгах» товчоор өмнөх төлбөрийн хариуг шалгана уу."}`);
    } finally { paymentRemovalRef.current.delete(id); }
  };

  const resetPaymentEntries = async () => {
    try { if (await recoverMissingQrBeforeAction()) return; }
    catch (error: unknown) { setScanStatus("not-found"); setScanMessage(error instanceof Error ? error.message : "Өмнөх QR төлбөрийг шалгаж чадсангүй. Мэдээллийг хэвээр үлдээлээ."); return; }
    if (cardPaymentRunRef.current || unresolvedCardPayment) {
      setScanMessage("Картын төлбөрийн төлөвийг шалгаж байна. Төлбөртэй сагсыг цэвэрлэх боломжгүй.");
      return;
    }
    if (qpayCreatingRef.current || paymentEntries.some(item => (item.method === "QR" && item.invoiceId) || (item.method === "CARD" && item.status === "confirmed"))) {
      setScanStatus("not-found");
      setScanMessage("Банкны төлбөртэй тул төлбөрүүдийг цэвэрлэх боломжгүй. Борлуулалтаа дуусгана уу.");
      return;
    }
    clearQPayCheckoutRecovery(organizationId, registerConfig?.id, clientSaleIdRef.current ?? undefined);
    setIsCardProcessing(false);
    setAutoCheckoutActive(false);
    setPaymentEntries([]);
    setPaymentFeedback({});
    setQpayModal(null);
    setLoyaltyRedeemSession(null);
    setCustomerDisplaySuccess(null);
    if (registerConfig?.id && clientSaleIdRef.current) clearQPayCheckoutAnchor(organizationId, registerConfig.id, clientSaleIdRef.current);
    clientSaleIdRef.current = null;
  };

  const releaseReviewedQrCheckout = useEventCallback((invoiceId: string, archiveId: string, automatic = false) => {
    if (automatic && !canReleaseReviewedUnpaidQr({ invoiceId, entries: paymentEntries,
      basketTotal: payableTotal, loyaltyMode: loyalty.mode, hasLoyaltyRedeemSession: Boolean(loyaltyRedeemSession),
      creditRepayment: Boolean(selectedCreditRepayment), companyReceipt })) return false;
    if (!registerConfig?.id || paymentEntries.length !== 1 || !paymentEntries.every(entry =>
      entry.method === "QR" && entry.status === "pending" && entry.invoiceId === invoiceId)) return false;
    const saleId = detachReviewedQPayCheckout(organizationId, registerConfig.id, invoiceId, archiveId);
    clearQPayCheckoutAnchor(organizationId, registerConfig.id, saleId);
    clearProgressTicker();
    setAutoCheckoutActive(false);
    setPaymentEntries([]);
    setPaymentFeedback({});
    setQpayModal(null);
    setLoyalty(initialLoyaltyState);
    setLoyaltyRedeemSession(null);
    setCustomerDisplaySuccess(null);
    setCashChangeReceipt(null);
    clientSaleIdRef.current = null;
    dispatch({ type: "clear-cart" });
    setView("register");
    setScanStatus("idle");
    setScanMessage(`Өмнөх QR сагсыг тулгалтад хадгалж, касс чөлөөлөгдлөө. Банкны цуцлалт баталгаажаагүй. Төлсөн бол дахин төлүүлэхгүй. Лавлах: ${archiveId}`);
    return true;
  });

  const deferCurrentPendingQrCheckout = async () => {
    const invoiceId = paymentEntries.find(entry => entry.method === "QR" && entry.status === "pending")?.invoiceId;
    if (!invoiceId || !registerConfig?.id || deferringCheckoutRef.current || qpayCreatingRef.current || cardPaymentRunRef.current || isCardProcessing || saleLoading || autoFinalizing ||
      !canDeferPendingQrCheckout(paymentEntries, Boolean(selectedCreditRepayment))) return;
    const scope = currentPaymentCheckoutScope();
    deferringCheckoutRef.current = true;
    setDeferringCheckout(true);
    try {
      const saved = loadQPayCheckoutRecovery(organizationId, registerConfig.id);
      if (!saved || saved.clientSaleId !== scope.clientSaleId) throw new Error("Сагсны мэдээлэл өөрчлөгдсөн байна. Дахин шалгана уу.");
      const archived = await deferPendingQPayCheckout(invoiceId, JSON.stringify(saved));
      if (!isCurrentPaymentCheckout(scope, currentPaymentCheckoutScope())) return;
      if (releaseReviewedQrCheckout(invoiceId, archived.archiveId)) {
        setPaymentMethod("CASH");
        setScanMessage("Хүлээгдэж буй QR сагсыг хадгаллаа. Дараагийн борлуулалтаа эхлүүлнэ үү. Өмнөх төлбөрийн хариуг сервер үргэлжлүүлэн шалгана.");
      }
    } catch (error: unknown) {
      setScanStatus("not-found");
      setScanMessage(error instanceof Error ? error.message : "Сагсыг хадгалж чадсангүй. Дахин оролдоно уу.");
    } finally { deferringCheckoutRef.current = false; setDeferringCheckout(false); }
  };

  const cancelCheckoutAndClearCart = async () => {
    if (!isCardProcessing && !cardPaymentRunRef.current && !selectedCreditRepayment && canArchivePendingCardCheckout(paymentEntries)) {
      await archiveCurrentPaidCardCheckout(true);
      return;
    }
    if (canDeferPendingQrCheckout(paymentEntries, Boolean(selectedCreditRepayment))) {
      await deferCurrentPendingQrCheckout();
      return;
    }
    // A pending card is a cancellation target, never permission to clear its cart.
    if (getEffectiveCardProvider(registerConfig) === "ANDROID_PGW" &&
        (cardPaymentRunRef.current || unresolvedCardPayment)) {
      if (cardPaymentRunRef.current) { await handleCancelCardPayment(); return; }
      const entry = paymentEntries.find(item => item.method === "CARD" && item.status === "pending" && item.attemptId);
      if (!entry?.attemptId || isCancellingCard) return;
      const saleId = clientSaleIdRef.current;
      setIsCancellingCard(true);
      try {
        const result = await cancelPendingClientBridgePayment({
          attemptId: entry.attemptId,
          getStatus: id => getCardAttemptStatus(id, AbortSignal.timeout(8_000)),
          cancel: async () => {
            if (registerConfig?.id && usesPairedAndroidPgwCommands(registerConfig)) {
              await runAndroidPgwCommand({ operation: "cancel", registerId: registerConfig.id, attemptId: entry.attemptId });
            }
          },
        });
        if (saleId !== clientSaleIdRef.current) return;
        if (result.status === "APPROVED" || result.status === "DECLINED") {
          await checkCardPayment(entry.id, undefined, result);
        } else {
          setScanStatus("not-found");
          setScanMessage("Цуцлалт хараахан баталгаажаагүй. Терминалын Cancel товчийг дарж, төлөвөө шалгана уу. Сагсыг хэвээр хадгаллаа.");
        }
      } catch (error: unknown) {
        if (saleId !== clientSaleIdRef.current) return;
        setScanStatus("not-found");
        setScanMessage(error instanceof Error ? error.message : "Цуцлалтыг баталгаажуулж чадсангүй. Төлөвөө шалгана уу.");
      } finally { setIsCancellingCard(false); }
      return;
    }
    try { if (await recoverMissingQrBeforeAction()) return; }
    catch (error: unknown) { setScanStatus("not-found"); setScanMessage(error instanceof Error ? error.message : "Өмнөх QR төлбөрийг шалгаж чадсангүй. Сагсыг хэвээр үлдээлээ."); return; }
    if (!cardPaymentRunRef.current && !isCardProcessing && !deferringCheckoutRef.current &&
        registerConfig?.id && clientSaleIdRef.current && canArchiveMissingCardCheckout(paymentEntries, missingCardAttemptIds)) {
      if (!window.confirm("Серверт олдоогүй картын хүсэлт болон сагсны мэдээллийг тусад нь хадгалж, кассаа чөлөөлөх үү? Энэ нь банкны гүйлгээг цуцлахгүй. Төлсөн бол дахин төлүүлэхгүйгээр тулгаж шалгана.")) return;
      const saleId = clientSaleIdRef.current;
      deferringCheckoutRef.current = true;
      setDeferringCheckout(true);
      try {
        const notice = await archiveMissingCardCheckout({ organizationId, registerId: registerConfig.id,
          clientSaleId: saleId, missingIds: missingCardAttemptIds,
          archive: request => posRequest<{ archiveId: string }>("/pos/payments/recovery/archive", {
            method: "POST", signal: AbortSignal.timeout(20_000),
            body: { organizationId, registerId: registerConfig.id, ...request },
          }),
        });
        if (clientSaleIdRef.current !== saleId) return;
        setMissingCardArchiveNotice(notice);
        setMissingCardAttemptIds([]);
        clearProgressTicker();
        setAutoCheckoutActive(false);
        setPaymentEntries([]);
        setPaymentFeedback({});
        setQpayModal(null);
        setLoyalty(initialLoyaltyState);
        setLoyaltyRedeemSession(null);
        setSelectedCreditRepayment(null);
        setCustomerDisplaySuccess(null);
        setCashChangeReceipt(null);
        clientSaleIdRef.current = null;
        dispatch({ type: "clear-cart" });
        setView("register");
        setScanStatus("idle");
        setScanMessage(`Өмнөх сагс тусад нь хадгалагдаж, касс чөлөөлөгдлөө. Төлсөн бол дахин төлүүлэхгүй. Лавлах дугаар: ${notice.archiveId}`);
      } catch (error: unknown) {
        setScanStatus("not-found");
        setScanMessage(error instanceof Error ? error.message : "Сагсны мэдээллийг найдвартай хадгалж чадсангүй. Мэдээллийг хэвээр үлдээлээ.");
      } finally { deferringCheckoutRef.current = false; setDeferringCheckout(false); }
      return;
    }
    if (cardPaymentRunRef.current || unresolvedCardPayment) {
      setScanStatus("idle");
      setScanMessage("Картын төлбөрийн төлөвийг шалгаж байна. Төлбөр батлагдаагүй байхад сагсыг цуцлах боломжгүй.");
      return;
    }
    if (qpayCreatingRef.current) {
      setScanStatus("not-found");
      setScanMessage(
        "QR нэхэмжлэл үүсгэж байна. Хариу ирсний дараа гүйлгээг цуцална уу.",
      );
      return;
    }

    if (isCardProcessing) {
      setScanStatus("not-found");
      setScanMessage(
        "Картын төлбөр боловсруулагдаж байна. Дууссаны дараа гүйлгээг цуцална уу.",
      );
      return;
    }

    if (paymentEntries.some((entry) => entry.status === "confirmed")) {
      setScanStatus("not-found");
      setScanMessage(
        "Баталгаажсан төлбөртэй тул сагсыг цэвэрлэх боломжгүй. Гүйлгээг эхлээд дуусгана уу.",
      );
      return;
    }

    const missingQrScope = currentPaymentCheckoutScope();
    let missingQrId: string | null;
    try {
      missingQrId = await resolveMissingQrCancellationTarget(paymentEntries, qpayModal, qpayCreatingRef.current,
        invoiceId => getQPayInvoiceStatus(invoiceId, undefined, false));
      if (!isCurrentPaymentCheckout(missingQrScope, currentPaymentCheckoutScope())) return;
    } catch (error: unknown) {
      setScanStatus("not-found");
      setScanMessage(error instanceof Error ? error.message : "QR хүсэлтийн мэдээллийг авч чадсангүй. Дахин оролдоно уу.");
      return;
    }
    if (missingQrId && registerConfig?.id) {
      if (deferringCheckoutRef.current) return;
      const scope = currentPaymentCheckoutScope();
      deferringCheckoutRef.current = true;
      setDeferringCheckout(true);
      try {
        const saved = loadQPayCheckoutRecovery(organizationId, registerConfig.id);
        if (!saved) throw new Error("Сагсны мэдээлэл хадгалагдаагүй байна. Дахин оролдоно уу.");
        const archive = await archiveExpiredQPayCheckout(missingQrId, JSON.stringify(saved), undefined, true);
        if (!isCurrentPaymentCheckout(scope, currentPaymentCheckoutScope())) return;
        if (releaseReviewedQrCheckout(missingQrId, archive.archiveId)) {
          setScanMessage("QR үүсээгүй төлбөрийн хүсэлт хаагдаж, касс чөлөөлөгдлөө.");
        }
      } catch (error: unknown) {
        setScanStatus("not-found");
        setScanMessage(error instanceof Error ? error.message : "Хүсэлтийг хааж чадсангүй. Дахин оролдоно уу.");
      } finally {
        deferringCheckoutRef.current = false;
        setDeferringCheckout(false);
      }
      return;
    }

    const confirmed = window.confirm(
      "Энэ гүйлгээг цуцалж, сагсан дахь бүх барааг арилгах уу?",
    );
    if (!confirmed) return;

    const pendingQpayIds = paymentEntries
      .filter(
        (entry) =>
          entry.method === "QR" &&
          entry.status === "pending" &&
          entry.invoiceId,
      )
      .map((entry) => entry.invoiceId as string);

    const cancellationDeadline = AbortSignal.timeout(15_000);
    const cancellationScope = currentPaymentCheckoutScope();
    const showCancellationTimeout = () => {
      setPaymentFeedback(previous => ({ ...previous, QR: { kind: "unknown", message: QR_WAIT_TIMEOUT_MESSAGE } }));
      setScanStatus("not-found");
      setScanMessage(`Цуцалж чадсангүй. ${QR_WAIT_TIMEOUT_MESSAGE}`);
    };
    try {
      for (const invoiceId of pendingQpayIds) {
        const cancellation = await cancelQPayInvoice(invoiceId, true, cancellationDeadline);
        if (!isCurrentPaymentCheckout(cancellationScope, currentPaymentCheckoutScope())) return;
        if (!isQPayCancellationConfirmed(cancellation)) throw new Error("QR цуцлалтыг банк баталгаажуулаагүй байна.");
        if (registerConfig?.id && clientSaleIdRef.current) acknowledgeCancelledQPayRecovery(organizationId, registerConfig.id, clientSaleIdRef.current, invoiceId, cancellation);
      }
    } catch (error) {
      if (!isCurrentPaymentCheckout(cancellationScope, currentPaymentCheckoutScope())) return;
      if (cancellationDeadline.aborted) { showCancellationTimeout(); return; }
      const recheckedStatuses: QPayCancellationProof[] = [];
      let recheckFailed = false;

      for (const invoiceId of pendingQpayIds) {
        try {
          const invoice = await getQPayInvoiceStatus(invoiceId, cancellationDeadline);
          if (!isCurrentPaymentCheckout(cancellationScope, currentPaymentCheckoutScope())) return;
          if (invoice.status === "PAID") {
            applyObservedQPayPaid(cancellationScope, invoiceId, invoice);
            return;
          }

          recheckedStatuses.push(invoice);
        } catch {
          recheckFailed = true;
        }
      }

      if (cancellationDeadline.aborted) { showCancellationTimeout(); return; }
      if (
        recheckFailed ||
        !canClearCheckoutAfterCancelFailure(recheckedStatuses)
      ) {
        if (!recheckFailed && recheckedStatuses.length === 1 && recheckedStatuses[0]?.status === "EXPIRED" &&
            pendingQpayIds.length === 1 && paymentEntries.length === 1 && registerConfig?.id) {
          const saved = loadQPayCheckoutRecovery(organizationId, registerConfig.id);
          if (saved && window.confirm("QR цуцлалтыг банк баталгаажуулсангүй. Сагсыг төлбөрийн лавлахтай нь тулгалтад хадгалж, кассыг чөлөөлөх үү? Төлсөн бол дахин төлүүлэхгүй.")) {
            try {
              const archive = await archiveExpiredQPayCheckout(pendingQpayIds[0]!, JSON.stringify(saved), cancellationDeadline);
              if (releaseReviewedQrCheckout(pendingQpayIds[0]!, archive.archiveId)) return;
            } catch (archiveError: unknown) {
              setScanStatus("not-found");
              setScanMessage(archiveError instanceof Error ? archiveError.message : "Сагсыг хадгалж чадсангүй");
              return;
            }
          }
        }
        setScanStatus("not-found");
        setScanMessage(
          error instanceof Error
            ? `${error.message} Төлбөрийн мэдээлэл болон сагсыг аюулгүй байдлын үүднээс хэвээр үлдээлээ.`
            : "QR төлөвийг баталгаажуулж чадсангүй. Төлбөрийн мэдээлэл болон сагсыг хэвээр үлдээлээ.",
        );
        return;
      }
    }

    clearProgressTicker();
    setAutoCheckoutActive(false);
    setPaymentEntries([]);
    setPaymentFeedback({});
    setQpayModal(null);
    setLoyalty(initialLoyaltyState);
    setLoyaltyRedeemSession(null);
    setCustomerDisplaySuccess(null);
    setCashChangeReceipt(null);
    clearQPayCheckoutRecovery(organizationId, registerConfig?.id, clientSaleIdRef.current ?? undefined, false, pendingQpayIds.length > 0);
    if (registerConfig?.id && clientSaleIdRef.current) clearQPayCheckoutAnchor(organizationId, registerConfig.id, clientSaleIdRef.current);
    clientSaleIdRef.current = null;
    dispatch({ type: "clear-cart" });
    setView("register");
    setScanStatus("idle");
    setScanMessage("Гүйлгээ цуцлагдаж, сагс цэвэрлэгдлээ.");
  };

  const lookupLoyalty = async () => {
    const phone = loyalty.phone.replace(/\D/g, "");
    if (phone.length < 6) {
      setLoyaltyRedeemSession(null);
      setLoyalty((prev) => ({ ...prev, lookupError: "Утасны дугаар оруулна уу." }));
      return;
    }

    setLoyaltyRedeemSession(null);
    setLoyalty((prev) => ({ ...prev, lookupLoading: true, lookupError: "" }));
    try {
      const response = await authFetch(`${API}/pos/loyalty/lookup?phone=${encodeURIComponent(phone)}`, {
        cache: "no-store",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.message || "M Point мэдээлэл авахад алдаа гарлаа");
      }
      setLoyalty((prev) => ({
        ...prev,
        found: Boolean(data.found),
        customerName: data.customerName ?? null,
        balance: Number(data.balance || 0),
        earnRate: Number(data.earnRate || 0.01),
        membershipBadge: data.membershipBadge || "NONE",
        lookupError: data.found ? "" : "Энэ дугаартай M Point хэрэглэгч олдсонгүй.",
        redeemPoints: Math.min(prev.redeemPoints, Number(data.balance || 0), totals.grandTotal),
      }));
    } catch (error: any) {
      setLoyalty((prev) => ({
        ...prev,
        found: false,
        lookupError: error?.message || "M Point мэдээлэл авахад алдаа гарлаа",
      }));
    } finally {
      setLoyalty((prev) => ({ ...prev, lookupLoading: false }));
    }
  };

  const requestLoyaltyRedeemQr = async (redeemPoints: number) => {
    const phone = loyalty.phone.replace(/\D/g, "");
    const safePoints = Math.max(0, Math.min(loyalty.balance, totals.grandTotal, Math.floor(Number(redeemPoints) || 0)));
    const branchId = registerConfig?.branchId || shift?.branchId || "";

    if (!loyalty.found || phone.length < 6) {
      setScanStatus("not-found");
      setScanMessage("Эхлээд M Point хэрэглэгчээ утсаар шалгана уу.");
      return;
    }
    if (!branchId) {
      setScanStatus("not-found");
      setScanMessage("M Point QR үүсгэхийн тулд POS салбар шаардлагатай.");
      return;
    }
    if (safePoints <= 0) {
      setScanStatus("not-found");
      setScanMessage("Хасуулах M Point дүнгээ оруулна уу.");
      return;
    }

    setLoyaltyRedeemLoading(true);
    try {
      const session = await createLoyaltyRedeemSession({
        phone,
        redeemPoints: safePoints,
        saleTotal: totals.grandTotal,
        branchId,
        registerId: registerConfig?.id,
        organizationId,
      });
      setLoyaltyRedeemSession(session);
      setLoyalty((prev) => ({ ...prev, mode: "REDEEM", redeemPoints: safePoints }));
      setScanStatus("idle");
      setScanMessage("M Point QR үүслээ. Хэрэглэгч MGL app-аар баталгаажуулна.");
    } catch (error: any) {
      setLoyaltyRedeemSession(null);
      setScanStatus("not-found");
      setScanMessage(error?.message || "M Point QR үүсгэхэд алдаа гарлаа");
    } finally {
      setLoyaltyRedeemLoading(false);
    }
  };

  const refreshLoyaltyRedeemSession = async () => {
    if (!loyaltyRedeemSession?.id) return;

    setLoyaltyRedeemLoading(true);
    try {
      const session = await getLoyaltyRedeemSessionStatus(loyaltyRedeemSession.id);
      setLoyaltyRedeemSession(session);
      if (session.status === "CONFIRMED") {
        setScanStatus("success");
        setScanMessage(`M Point ${session.requestedPoints.toLocaleString("mn-MN")} баталгаажлаа.`);
      } else if (session.status === "EXPIRED") {
        setScanStatus("not-found");
        setScanMessage("M Point QR хугацаа дууссан. Дахин QR үүсгэнэ үү.");
      }
    } catch (error: any) {
      setScanStatus("not-found");
      setScanMessage(error?.message || "M Point QR төлөв шалгахад алдаа гарлаа");
    } finally {
      setLoyaltyRedeemLoading(false);
    }
  };

  const clearLoyaltyRedeemSession = () => {
    setLoyaltyRedeemSession(null);
  };

  const applyPaymentMethod = (method: PaymentMethod) => {
    if (selectedCreditRepayment && method === "CREDIT") {
      setScanStatus("not-found");
      setScanMessage("Зээлийн төлөлтийг дахин зээлээр хийх боломжгүй.");
      return;
    }
    setPaymentMethod(method);
    setScanStatus("idle");
    setScanMessage("");
    if (method !== "QR") {
      setQpayModal(null);
    }
  };

  const methodSwitchDisabled = qpayCreating || saleLoading || autoFinalizing || creditRepaymentSubmitting || state.cart.length === 0;
  const methodSwitch = usePaymentMethodSwitch({
    entries: paymentEntries,
    remaining,
    processing: isCardProcessing,
    disabled: methodSwitchDisabled,
    apply: applyPaymentMethod,
    resolvePending: async (entry) => {
      if (entry.method === "QR" && entry.invoiceId) {
        const cancelled = await cancelQPayInvoice(entry.invoiceId, true);
        if (!canSwitchAfterQrCancellation(cancelled)) {
          throw new Error("QR цуцлалтыг банк баталгаажуулаагүй тул өөр төлбөр эхлүүлэхгүй. Төлөвөө шалгана уу.");
        }
        if (registerConfig?.id && clientSaleIdRef.current) {
          acknowledgeCancelledQPayRecovery(organizationId, registerConfig.id, clientSaleIdRef.current, entry.invoiceId, cancelled);
          if (!paymentEntries.some(item => item.method === "QR" && item.id !== entry.id)) clearQPayCheckoutAnchor(organizationId, registerConfig.id, clientSaleIdRef.current);
        }
        setPaymentEntries(previous => previous.filter(item => item.id !== entry.id || item.status === "confirmed"));
        setQpayModal(current => current?.invoiceId === entry.invoiceId ? null : current);
        clearPaymentFeedback("QR");
        return;
      }
      if (entry.method === "CARD") {
        const run = cardPaymentRunRef.current;
        if (run?.pendingId === entry.id) {
          if (!run.authorizationStarted) {
            run.cancelled = true;
            run.abortController.abort();
            cardPaymentRunRef.current = null;
            setIsCardProcessing(false);
            clearProgressTicker();
            setPaymentEntries(previous => previous.filter(item => item.id !== entry.id));
            return;
          }
          if (run.provider === "MINU_AGENT") await handleCancelCardPayment();
          else if (run.provider === "PUSH_ECR" && run.terminalId) {
            const cancellation = await cancelPushEcr(run.terminalId);
            if (!cancellation.succeed) throw new Error(cancellation.message || "Терминал цуцлалтыг баталгаажуулаагүй байна.");
          }
        }
        await checkCardPayment(entry.id, AbortSignal.timeout(20_000));
        return;
      }
      throw new Error("Өмнөх төлбөрийн лавлах үүсэж байна. Түр хүлээгээд дахин оролдоно уу.");
    },
  });
  const handlePaymentMethodChange = (method: PaymentMethod) => {
    if (method === paymentMethod && !methodSwitch.pending) return;
    if (selectedCreditRepayment && method === "CREDIT") return;
    void (async () => {
      try { if (await recoverMissingQrBeforeAction()) return; await methodSwitch.request(method); }
      catch (error: unknown) { setScanStatus("not-found"); setScanMessage(error instanceof Error ? error.message : "Өмнөх QR төлбөрийг шалгаж чадсангүй. Шинэ төлбөр эхлээгүй."); }
    })();
  };
  usePendingCardPayments(paymentEntries,
    getEffectiveCardProvider(registerConfig) !== "MINU_AGENT" && !isCardProcessing && !deferringCheckout,
    checkCardPayment,
  );

  const openCheckout = async (method: PaymentMethod = "CASH", splitPayment = false) => {
    if (employeePriceChecking) return;
    if (state.cart[0]?.employeePricing) clientSaleIdRef.current = state.cart[0].employeePricing.quoteId;
    if (state.cart.length === 0 || saleLoading || isCardProcessing || autoFinalizingRef.current) return;
    if (!registerConfig?.branchId || registerConfig.isActive === false) {
      setScanStatus("not-found");
      setScanMessage("Төлбөр авахын тулд идэвхтэй POS кассаа сонгоно уу.");
      setShowSetupPanel(true);
      return;
    }
    if (!shiftReady || !shift?.id || shiftRegisterMismatch) {
      setScanStatus("not-found");
      setScanMessage("Төлбөр эхлүүлэхийн өмнө кассын ээлжээ нээж шалгана уу.");
      setShowShiftPanel(true);
      return;
    }
    if (selectedCreditRepayment && method === "CREDIT") {
      setScanStatus("not-found");
      setScanMessage("Зээлийн төлөлтийг дахин зээлээр хийх боломжгүй.");
      return;
    }
    if (qpayCreatingRef.current || paymentEntries.length > 0) {
      if (!qpayCreatingRef.current && !paymentEntries.some((entry) => entry.status === "pending")) {
        handlePaymentMethodChange(method);
      }
      setSplitPaymentMode(splitPayment);
      setView("checkout");
      return;
    }
    if (checkoutStartingRef.current) return;
    checkoutStartingRef.current = true;
    setCheckoutStarting(true);
    try {
      const latest = await fetchRegisterConfig(registerConfig.id);
      assertRetailCheckoutContext(latest, shift, organizationId);
      const membership = state.cart[0]?.clubMembership;
      if (membership) {
        const checked = await posRequest<{ membership: unknown }>(`/pos/club-membership?organizationId=${encodeURIComponent(organizationId)}&phone=${membership.phone}`);
        if (!isMglClubPosMembership(checked.membership) || checked.membership.tier !== membership.tier) {
          throw new Error("MGL Club эрх өөрчлөгдсөн байна. Хөнгөлөлтийг хасаад дахин шалгана уу.");
        }
      }
      setRegisterConfig(latest);
      setRegisterConnectionError("");
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Кассын тохиргоог шалгаж чадсангүй. Төлбөр эхлүүлээгүй.";
      setRegisterConnectionError(message);
      setScanStatus("not-found");
      setScanMessage(message);
      return;
    } finally {
      checkoutStartingRef.current = false;
      setCheckoutStarting(false);
    }
    setPaymentMethod(method);
    setQpayModal(null);
    setLoyaltyRedeemSession(null);
    setCustomerDisplaySuccess(null);
    setPaymentEntries([]);
    setPaymentFeedback({});
    setLoyalty((previous) => ({ ...initialLoyaltyState, phone: previous.phone, mode: "NONE" }));
    setCashChangeReceipt(null);
    setSplitPaymentMode(splitPayment);
    setView("checkout");
    setAutoCheckoutActive(false);
    setScanStatus("idle");
    setScanMessage("");
  };

  const startPaymentFromKeyboard = useEventCallback((event: KeyboardEvent) => {
    if (!posEnabled || event.ctrlKey || event.metaKey || event.altKey || overlayOpen || salesHistoryOpen || view !== "register") return;
    const method = paymentMethodForKey(event.key) ?? (event.key === "F12" ? "CASH" : undefined);
    if (!method || document.querySelector('[role="dialog"], dialog[open]')) return;
    event.preventDefault();
    void openCheckout(method);
  });
  useEffect(() => {
    window.addEventListener("keydown", startPaymentFromKeyboard);
    return () => window.removeEventListener("keydown", startPaymentFromKeyboard);
  }, [startPaymentFromKeyboard]);

  useEffect(() => {
    if (!autoCheckoutActive) return;
    if (view !== "checkout") return;
    // Queued completion is not an in-flight sale. Release it when a prerequisite
    // fails so it cannot permanently disable checkout controls.
    if (saleLoading || autoFinalizing || autoFinalizingRef.current || isCardProcessing || qpayCreating || creditRepaymentSubmitting || shiftLoading) return;
    if (finalizationBlocker || !canFinalizeSale) {
      setAutoCheckoutActive(false);
      setScanStatus("not-found");
      setScanMessage(finalizationBlocker || "Төлбөрийн дүн, задаргааг шалгаад гүйлгээг дахин батална уу.");
      return;
    }

    autoFinalizingRef.current = true;
    setAutoFinalizing(true);
    void handleCreateDemoSale().finally(() => {
      autoFinalizingRef.current = false;
      setAutoFinalizing(false);
      setAutoCheckoutActive(false);
    });
  }, [
    autoCheckoutActive,
    view,
    finalizationBlocker,
    isCardProcessing,
    qpayCreating,
    creditRepaymentSubmitting,
    shiftLoading,
    canFinalizeSale,
    saleLoading,
    autoFinalizing,
    shift?.id,
    registerConfig?.branchId,
    shiftRegisterMismatch,
    handleCreateDemoSale,
  ]);

  useEffect(() => {
    // The recovery reference exists before the server has created the invoice.
    // Start status requests only once creation settles (including uncertain failures).
    if (qpayCreating) return;
    const pendingQpayIds = paymentEntries
      .filter((item) => item.method === "QR" && item.status === "pending" && item.invoiceId)
      .map((item) => item.invoiceId as string);

    if (pendingQpayIds.length === 0) return;

    const controller = new AbortController();
    const inFlight = new Set<string>();
    const lastProviderCheck = new Map<string, number>();
    const expected = currentPaymentCheckoutScope();
    const poll = () => {
      pendingQpayIds.forEach((invoiceId) => {
        if (inFlight.has(invoiceId) || controller.signal.aborted) return;
        inFlight.add(invoiceId);
        void (async () => {
          try {
            const refreshProvider = Date.now() - (lastProviderCheck.get(invoiceId) || 0) >= 15000;
            if (refreshProvider) lastProviderCheck.set(invoiceId, Date.now());
            const status = await getQPayInvoiceStatus(invoiceId, controller.signal, refreshProvider);
            if (controller.signal.aborted || !isCurrentPaymentCheckout(expected, currentPaymentCheckoutScope())) return;
            if (status.invoiceId !== invoiceId) throw new Error("QR төлбөрийн нэхэмжлэлийн дугаар зөрүүтэй байна.");
            if (applyObservedQPayCancelled(expected, invoiceId, status)) return;
            if (status.status === "EXPIRED" && status.reviewArchiveId && releaseReviewedQrCheckout(invoiceId, status.reviewArchiveId, true)) return;
            if (status.recoveryRequired) {
              setScanStatus("not-found");
              setScanMessage(status.recoveryMessage || "QR төлбөрийн банкны хариуг тулгаж шалгуулна уу. Дахин төлөхгүй.");
              return;
            }


            if (status.status === "PENDING" && status.qrText && !qpayModal) {
              setQpayModal({ open: true, invoiceId, amount: status.amount, qrText: status.qrText, qrImage: status.qrImage || "", expiresAt: status.expiresAt });
            }
            if (status.status === "PAID") {
              applyObservedQPayPaid(expected, invoiceId, status);
            }

            if (status.status === "EXPIRED") {
              // Keep the invoice for reconciliation: a bank payment may arrive late.
              setQpayModal((current) =>
                current?.invoiceId === invoiceId ? null : current,
              );
              clearProgressTicker();
              setScanStatus("not-found");
              setScanMessage(
                "QR-ийн хугацаа дууссан. Төлсөн бол дахин төлөхгүй. Төлөвөө шалгах эсвэл “Гүйлгээ цуцалж, сагс цэвэрлэх” товчийг дарна уу.",
              );
            }
          } catch (error: unknown) {
            if (!controller.signal.aborted && isCurrentPaymentCheckout(expected, currentPaymentCheckoutScope())) {
              setScanStatus("not-found");
              setScanMessage(error instanceof Error ? error.message : "QR төлбөрийн төлөв шалгаж чадсангүй. Холболтыг дахин шалгаж байна. Төлсөн бол дахин төлөхгүй, баталгаажилтыг хүлээнэ үү.");
            }
          } finally {
            inFlight.delete(invoiceId);
          }
        })();
      });
    };
    poll();
    const timer = window.setInterval(poll, 3000);
    const resume = () => { if (document.visibilityState === "visible") poll(); };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);

    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [paymentEntries, qpayModal?.invoiceId, qpayCreating, remaining, loyaltyReady, organizationId, registerConfig?.id, applyObservedQPayPaid, applyObservedQPayCancelled, releaseReviewedQrCheckout]);

  useEffect(() => {
    if (!loyaltyRedeemSession?.id || loyaltyRedeemSession.status !== "PENDING") return;

    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const session = await getLoyaltyRedeemSessionStatus(loyaltyRedeemSession.id);
          setLoyaltyRedeemSession(session);
          if (session.status === "CONFIRMED") {
            setScanStatus("success");
            setScanMessage(`M Point ${session.requestedPoints.toLocaleString("mn-MN")} баталгаажлаа.`);
          }
          if (session.status === "EXPIRED") {
            setScanStatus("not-found");
            setScanMessage("M Point QR хугацаа дууссан. Дахин QR үүсгэнэ үү.");
          }
        } catch {
          // Keep polling; transient network errors should not block checkout.
        }
      })();
    }, 2500);

    return () => window.clearInterval(timer);
  }, [loyaltyRedeemSession?.id, loyaltyRedeemSession?.status]);

  useEffect(() => {
    const payload: CustomerDisplayPayload = {
      lines: state.cart,
      totals,
      displayTheme: customerDisplayTheme,
      registerName: registerConfig?.name,
      branchName: registerConfig?.branch.name,
      cashierName: shift?.cashierName,
      loyaltyPoints: loyalty.found && loyalty.mode !== "NONE"
        ? Math.max(0, Math.floor(Math.max(0, totals.grandTotal - appliedLoyaltyRedeem) * loyalty.earnRate))
        : null,
      qpayModal,
      loyaltyRedeemSession,
      customerSuccess: customerDisplaySuccess,
      ts: Date.now(),
    };

    customerPayloadRef.current = payload;
    publishCustomerDisplayPayload(payload, () => localStorage, syncChannelRef.current);
  }, [
    state.cart,
    totals,
    customerDisplayTheme,
    qpayModal,
    loyaltyRedeemSession,
    customerDisplaySuccess,
    registerConfig?.name,
    registerConfig?.branch.name,
    shift?.cashierName,
    loyalty.found,
    loyalty.mode,
    loyalty.earnRate,
    appliedLoyaltyRedeem,
  ]);

  const openCustomerDisplay = () => {
    const existing = customerWindowRef.current;
    if (existing && !existing.closed) {
      existing.focus();
      return;
    }

    const popup = window.open(
      "/customer-display",
      "mgl-pos-customer-display",
      "popup=yes,width=1280,height=800,noopener,noreferrer",
    );

    if (!popup) return;

    customerWindowRef.current = popup;
    setDisplayOpened(true);

    const timer = window.setInterval(() => {
      if (popup.closed) {
        setDisplayOpened(false);
        customerWindowRef.current = null;
        window.clearInterval(timer);
      }
    }, 1000);
  };

  if (!posEnabled) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center bg-slate-50 px-6 text-center">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
          <p className="text-sm font-medium text-slate-500">
            POS кассын эрх шалгаж байна...
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      <MobileBlock />
      {browserOffline && <div role="alert" className="fixed inset-x-4 top-4 z-[160] mx-auto max-w-xl rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-950 shadow-lg">Интернет холболтгүй байна. Холболтоо сэргээгээд дахин оролдоно уу. Эхэлсэн төлбөр байгаа бол дахин төлбөр авахгүйгээр холболт сэргэхэд төлөвийг шалгана.</div>}

      {missingCardArchiveNotice && <div role="status" className="mx-4 my-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        <p className="font-semibold">Өмнөх сагс, картын хүсэлтийг тусад нь хадгалсан.</p>
        <p className="mt-1">Банкнаас мөнгө гарсан бол дахин төлүүлэхгүйгээр тулгаж шалгуулна уу. Лавлах дугаар: {missingCardArchiveNotice.archiveId}</p>
      </div>}
      {registerConfig && <EbarimtVatRecoveryNotice register={registerConfig}
        idle={view === "register" && state.cart.length === 0 && paymentEntries.length === 0 && !pendingEbarimtSale && !checkoutStarting && !autoFinalizing && !checkingEbarimt} />}
      {organizationId && <EbarimtAttachmentRecoveryNotice key={organizationId} organizationId={organizationId} onOpenHistory={() => { void reloadReceiptHistory(); setSalesHistoryOpen(true); }} />}
      {(pendingQrFiscal.pending > 0 || pendingQrFiscal.error) && <aside aria-label="QR борлуулалтын eBarimt сэргээх" className="mx-4 my-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        <p role="status" className="font-semibold">Өмнөх QR борлуулалтын eBarimt · {pendingQrFiscal.pending} хүлээгдэж байна</p>
        {pendingQrFiscal.error && <p role="alert" className="mt-1">{pendingQrFiscal.error}</p>}
        <p className="mt-1">Холболт сэргэхэд баримтыг үргэлжлүүлэн хадгална. Төлбөр дахин авахгүй.</p>
      </aside>}
      <ReceiptPrintNotice receipt={printableReceipt} onDismiss={() => setPrintableReceipt(null)} />
      <CashChangeNotice receipt={cashChangeReceipt} onDismiss={() => { setCashChangeReceipt(null); setCustomerDisplaySuccess(null); }} />
      {pendingEbarimtSale && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm">
          <div className="max-h-full w-full max-w-xl overflow-y-auto rounded-3xl border border-blue-100 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.18em] text-blue-600">eBarimt</p>
                <h3 className="mt-1 text-xl font-black text-slate-950">Баримтын төрөл сонгоно уу</h3>
                <p className="mt-1 text-sm font-semibold text-slate-500">
                  Төлбөр амжилттай баталгаажсан. Одоо хувь хүн эсвэл байгууллагын баримт үүсгэнэ.
                </p>
              </div>
              <button
                type="button"
                onClick={skipPendingEbarimtSale}
                disabled={ebarimtBuyerSubmitting || ebarimtCompanyLookupLoading}
                className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
                title="eBarimt алгасах"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4 px-6 py-5">
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setEbarimtBuyerMode("B2C");
                    setEbarimtBuyerError("");
                  }}
                  className={`rounded-2xl border px-4 py-4 text-left transition ${
                    ebarimtBuyerMode === "B2C"
                      ? "border-blue-500 bg-blue-50 ring-2 ring-blue-100"
                      : "border-slate-200 bg-white hover:border-blue-200"
                  }`}
                >
                  <p className="text-sm font-black text-slate-950">Хувь хүн</p>
                  <p className="mt-1 text-xs font-semibold text-slate-500">B2C_RECEIPT, QR шууд үүснэ.</p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEbarimtBuyerMode("B2B");
                    setEbarimtBuyerError("");
                  }}
                  className={`rounded-2xl border px-4 py-4 text-left transition ${
                    ebarimtBuyerMode === "B2B"
                      ? "border-emerald-500 bg-emerald-50 ring-2 ring-emerald-100"
                      : "border-slate-200 bg-white hover:border-emerald-200"
                  }`}
                >
                  <p className="text-sm font-black text-slate-950">Байгууллага</p>
                  <p className="mt-1 text-xs font-semibold text-slate-500">Регистрээр нэр, TIN-ийг автоматаар шалгаад B2B_RECEIPT үүсгэнэ.</p>
                </button>
              </div>

              {ebarimtBuyerMode === "B2B" && (
                <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-4">
                  <label className="text-xs font-black uppercase tracking-wide text-emerald-700">
                    Байгууллагын регистр
                  </label>
                  <div className="mt-2 flex gap-2">
                    <input
                      value={ebarimtCompanyRegNo}
                      onChange={(event) => {
                        setEbarimtCompanyRegNo(event.target.value.replace(/\D/g, "").slice(0, 7));
                        setEbarimtCompanyTin("");
                        setEbarimtCompanyName("");
                        setEbarimtCompanyLookupUnavailable(false);
                        setEbarimtBuyerError("");
                      }}
                      inputMode="numeric"
                      maxLength={7}
                      disabled={ebarimtCompanyLookupLoading || ebarimtBuyerSubmitting}
                      placeholder="7 оронтой РД"
                      className="h-11 min-w-0 flex-1 rounded-xl border border-emerald-200 bg-white px-3 text-sm font-black tracking-wide text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
                    />
                    <button
                      type="button"
                      onClick={() => void lookupCompanyTinForEbarimt()}
                      disabled={ebarimtCompanyLookupLoading || ebarimtBuyerSubmitting || ebarimtCompanyRegNo.length !== 7}
                      className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-black text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {ebarimtCompanyLookupLoading ? <Loader2 size={15} className="animate-spin" /> : null}
                      Мэдээлэл шалгах
                    </button>
                  </div>
                  {ebarimtCompanyLookupUnavailable ? (
                    <div className="mt-3 space-y-2">
                      <label htmlFor="manual-ebarimt-tin" className="block text-xs font-bold text-emerald-800">
                        Баталгаажуулсан ТТД (TIN)
                      </label>
                      <input
                        id="manual-ebarimt-tin"
                        value={ebarimtCompanyTin}
                        onChange={(event) => setEbarimtCompanyTin(normalizeEbarimtTin(event.target.value))}
                        disabled={ebarimtBuyerSubmitting}
                        inputMode="numeric"
                        maxLength={14}
                        aria-describedby="manual-ebarimt-tin-help"
                        className="h-11 w-full rounded-xl border border-emerald-200 bg-white px-3 text-sm font-bold text-slate-950 focus:border-emerald-500"
                      />
                      <p id="manual-ebarimt-tin-help" className="text-xs text-emerald-800">
                        <a className="font-bold underline" target="_blank" rel="noopener noreferrer"
                          href={`https://api.ebarimt.mn/api/info/check/getTinInfo?regNo=${ebarimtCompanyRegNo}`}>
                          eBarimt-ээс ТТД шалгах
                        </a>
                        {" · Лавлагааны data талбарт гарсан 11–14 оронтой дугаарыг оруулна."}
                      </p>
                    </div>
                  ) : ebarimtCompanyTin && (
                    <div className="mt-3 rounded-xl bg-white px-3 py-2 text-xs font-black text-emerald-700 ring-1 ring-emerald-100">
                      {ebarimtCompanyName && <p className="mb-1 text-sm">{ebarimtCompanyName}</p>}
                      <p>Татвар төлөгчийн дугаар (TIN): {ebarimtCompanyTin}</p>
                    </div>
                  )}
                  <p className="mt-2 text-xs font-semibold text-emerald-800">
                    7 оронтой регистрээ оруулаад шалгахад TIN автоматаар гарна.
                  </p>
                </div>
              )}

              {ebarimtBuyerError && (
                <div className="rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">
                  {ebarimtBuyerError}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50 px-6 py-4">
              <button
                type="button"
                onClick={skipPendingEbarimtSale}
                disabled={ebarimtBuyerSubmitting || ebarimtCompanyLookupLoading}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-600 transition hover:border-slate-300 hover:text-slate-900 disabled:opacity-50"
              >
                eBarimt алгасах
              </button>
              <button
                type="button"
                onClick={() => void submitPendingEbarimtSale(ebarimtBuyerMode)}
                disabled={
                  ebarimtBuyerSubmitting ||
                  ebarimtCompanyLookupLoading ||
                  (ebarimtBuyerMode === "B2B" &&
                    !isValidEbarimtTin(ebarimtCompanyTin))
                }
                className="inline-flex min-w-44 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-black text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {ebarimtBuyerSubmitting ? <Loader2 size={16} className="animate-spin" /> : null}
                {ebarimtBuyerMode === "B2B" ? "Байгууллагаар хэвлэх" : "Хувь хүнээр хэвлэх"}
              </button>
            </div>
          </div>
        </div>
      )}
    <div className={`${registerLayout.shell} hidden bg-slate-50 md:block`}>
      <div className={registerLayout.frame}>
      {registerConnectionError && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">{registerConnectionError}</p>
        {paymentEntries.some((entry) => entry.status === "confirmed") && <p className="mt-1">Төлбөр аль хэдийн авсан бол дахин авахгүй. Бүртгэгдсэн төлбөрийг хадгалж байна.</p>}
        <button type="button" onClick={() => { setShowSetupPanel(true); setSetupTab("existing"); }} className="mt-2 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold hover:bg-amber-100">Дэлгүүрийн касс сонгох</button>
      </div>}
      {/* ── Register setup banner ────────────────────────────────── */}
      {!registerConfig && !showSetupPanel && !showRegisterPicker && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex items-center gap-3">
          <AlertTriangle size={16} className="text-amber-600 shrink-0" />
          <p className="flex-1 text-sm text-amber-800 font-medium">
            POS бүртгэгдээгүй байна.
          </p>
          <button
            type="button"
            onClick={() => { setShowSetupPanel(true); setSetupError(""); }}
            className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600"
          >
            <Settings size={13} />
            Бүртгэх
          </button>
        </div>
      )}

      {/* ── Register picker (multiple approved registers) ──────────── */}
      {showRegisterPicker && !registerConfig && (
        <div className="rounded-2xl border border-violet-200 bg-white shadow-sm overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
            <p className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Monitor size={15} className="text-violet-600" />
              POS кассаа сонгох
            </p>
            <button
              type="button"
              onClick={() => setShowRegisterPicker(false)}
              className="text-slate-400 hover:text-slate-600"
            >
              <X size={16} />
            </button>
          </div>
          <div className="px-5 py-4 space-y-2">
            <p className="text-xs text-slate-500 mb-3">
              Таны байгууллагад бүртгэгдсэн {orgRegisters.length} POS касс байна. Нэгийг сонгоно уу.
            </p>
            {orgRegisters.map((reg) => (
              <button
                key={reg.id}
                type="button"
                onClick={() => {
                  if (blockQPayCartMutation()) return;
                  if (reg.organizationId !== organizationId || reg.mode !== "RETAIL") return;
                  localStorage.setItem(registerStorageKey, reg.id);
                  localStorage.removeItem(POS_REGISTER_ID_KEY);
                  setRegisterConfig(reg);
                  setShowRegisterPicker(false);
                }}
                className="w-full flex items-center gap-3 p-3 rounded-xl border border-slate-200 hover:border-violet-400 hover:bg-violet-50 transition-colors text-left"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-600">
                  <Monitor size={16} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-slate-800">{reg.name}</p>
                  <p className="text-xs text-slate-500">{reg.branch?.name}</p>
                </div>
                <div className="flex gap-1 flex-wrap justify-end">
                  {(reg.cardEnabled || reg.cardPaymentMode) && (
                    <span className="text-[10px] font-semibold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full">
                      {reg.cardPaymentMode === "MANUAL" ? "Карт · гараар" : "Карт · API"}
                    </span>
                  )}
                  {reg.qpayEnabled && (
                    <span className="text-[10px] font-semibold bg-sky-50 text-sky-700 px-2 py-0.5 rounded-full">QR төлбөр</span>
                  )}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {showSetupPanel && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto overscroll-contain bg-slate-950/55 p-4 backdrop-blur-sm sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="POS тохируулах"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setShowSetupPanel(false);
            }
          }}
        >
        <div className="w-full max-w-4xl overflow-hidden rounded-2xl border border-violet-200 bg-white shadow-2xl">
          {/* panel header */}
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
            <p className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Monitor size={15} className="text-violet-600" />
              POS тохируулах
            </p>
            <button
              type="button"
              onClick={() => setShowSetupPanel(false)}
              className="text-slate-400 hover:text-slate-600"
            >
              <X size={16} />
            </button>
          </div>

          {/* tabs */}
          <div className="flex border-b border-slate-100">
            <button
              type="button"
              onClick={() => { setSetupTab("new"); setSetupError(""); }}
              className={`flex-1 py-2.5 text-sm font-semibold transition-colors ${setupTab === "new" ? "bg-violet-50 text-violet-700 border-b-2 border-violet-500" : "text-slate-500 hover:bg-slate-50"}`}
            >
              Шинэ register үүсгэх
            </button>
            <button
              type="button"
              onClick={() => { setSetupTab("existing"); setSetupError(""); }}
              className={`flex-1 py-2.5 text-sm font-semibold transition-colors ${setupTab === "existing" ? "bg-violet-50 text-violet-700 border-b-2 border-violet-500" : "text-slate-500 hover:bg-slate-50"}`}
            >
              Байгаа ID оруулах
            </button>
          </div>

          <div className="px-5 py-4 space-y-3">
            {setupError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {setupError}
              </div>
            )}

            {setupTab === "new" ? (
              <div className="space-y-3">
                <p className="text-xs text-slate-500">
                  Энэ кассын нэрийг оруулна уу. Шинэ register үүсгэгдэн Admin батлалт хүлээнэ.
                </p>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-semibold text-slate-500">Нэр</label>
                  <input
                    value={setupName}
                    onChange={(e) => setSetupName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleSelfRegister()}
                    placeholder="Касс 1"
                    className="h-9 rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-semibold text-slate-500">Салбар</label>
                  {setupBranches.length === 0 ? (
                    <p className="text-xs text-amber-600">Салбар олдсонгүй. Эхлээд салбар бүртгэнэ үү.</p>
                  ) : (
                    <select
                      value={setupBranchId}
                      onChange={(e) => setSetupBranchId(e.target.value)}
                      className="h-9 rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100 bg-white"
                    >
                      {setupBranches.map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleSelfRegister}
                  disabled={setupRegistering || !setupName.trim() || !setupBranchId}
                  className="flex items-center gap-2 h-9 px-5 rounded-xl bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50 transition-colors"
                >
                  {setupRegistering ? <Loader2 size={14} className="animate-spin" /> : <Monitor size={14} />}
                  Register үүсгэх
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-500">
                  Өмнө нь Admin-аас авсан Register UUID-г оруулна уу.
                </p>
                <div className="flex gap-2">
                  <input
                    value={setupExistingId}
                    onChange={(e) => setSetupExistingId(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleConnectExisting()}
                    placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    className="flex-1 h-9 rounded-xl border border-slate-200 px-3 text-sm font-mono outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100"
                  />
                  <button
                    type="button"
                    onClick={handleConnectExisting}
                    disabled={setupRegistering || !setupExistingId.trim()}
                    className="h-9 px-4 rounded-xl bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50"
                  >
                    {setupRegistering ? <Loader2 size={14} className="animate-spin" /> : "Холбох"}
                  </button>
                </div>
              </div>
            )}

            {/* QPay status info */}
            <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <Info size={13} className="text-slate-400 shrink-0" />
                <span>QR төлбөр:</span>
                {registerConfig?.effectiveQpayEnabled ? (
                  <span className="font-semibold text-emerald-600">Идэвхтэй</span>
                ) : (
                  <span className="font-semibold text-amber-600">Тохируулаагүй</span>
                )}
              </div>
              <a
                href="/dashboard/profile?tab=qpay"
                className="text-xs font-semibold text-violet-600 hover:underline shrink-0"
              >
                QR төлбөрийн тохиргоо →
              </a>
            </div>

            {registerConfig && (
              <button
                type="button"
                onClick={handleDisconnectRegister}
                className="text-xs text-rose-500 hover:underline"
              >
                Одоогийн холболтыг салгах ({registerConfig.name})
              </button>
            )}
          </div>
        </div>
        </div>,
        document.body,
      )}

      {registerConfig && !registerConfig.isActive && !showSetupPanel && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2 text-sm text-amber-800 min-w-0">
            <AlertTriangle size={14} className="text-amber-600 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="font-semibold">
                {registerConfig.name}
                <span className="font-normal text-amber-600"> · {registerConfig.branch.name}</span>
              </p>
              <p className="text-xs text-amber-700 mt-0.5">
                Admin батлахыг хүлээж байна. ID-г Admin-д дамжуулна уу:
              </p>
              <p className="text-xs font-mono text-amber-900 bg-amber-100 rounded px-1.5 py-0.5 mt-1 break-all select-all">
                {registerConfig.id}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowSetupPanel(true)}
            className="text-slate-400 hover:text-slate-600 shrink-0 mt-0.5"
          >
            <Settings size={14} />
          </button>
        </div>
      )}

      {/* ── Shift open/close panel ─────────────────────────────── */}
      {showShiftPanel && registerConfig?.isActive && (
        <PosDialog
          title={shift ? "Ээлж хаах" : blockingShift ? "Нээлттэй ээлжийг шийдвэрлэх" : "Ээлж нээх"}
          description={shift ? "Бэлэн мөнгөө тоолж, ээлжийн тооцоог баталгаажуулна." : "Борлуулалт эхлүүлэхийн өмнө кассын эхлэх үлдэгдлээ бүртгэнэ."}
          busy={shiftLoading}
          wide={Boolean(shift || blockingShift)}
          onClose={() => setShowShiftPanel(false)}
        >
              {!shift && blockingShift ? (
                <RegisterShiftConflict
                  key={blockingShift.id}
                  shift={blockingShift}
                  busy={shiftLoading}
                  settlesTerminal={Boolean(shiftSettlementTerminal(registerConfig, getEffectiveCardProvider(registerConfig)))}
                  onRefresh={() => void loadShift()}
                  onClose={async (shiftId, amount, note) => {
                    const terminalId = shiftSettlementTerminal(registerConfig, getEffectiveCardProvider(registerConfig));
                    await closeBlocking(shiftId, amount, note, terminalId);
                    reloadShiftHistory();
                    setScanMessage("Өмнөх ээлж хаагдлаа. Одоо өөрийн ээлжийг нээнэ үү.");
                    setScanStatus("success");
                  }}
                />
              ) : !shift ? (
                <ShiftOpeningForm
                  value={openingCashInput}
                  onChange={setOpeningCashInput}
                  busy={shiftLoading}
                  ready={shiftReady}
                  error={shiftError ?? ""}
                  registerName={registerConfig.name}
                  onRefresh={() => { void loadShift(); }}
                  onSubmit={async () => {
                    if (!registerConfig.branchId) return;
                    try {
                      await openShift(registerConfig.branchId, Number(openingCashInput), registerConfig.id);
                      setShowShiftPanel(false);
                      setShowPosSettings(false);
                      setShowShiftHistoryPanel(false);
                      setSalesHistoryOpen(false);
                      setView("register");
                      setOpeningCashInput("");
                      setScanMessage("Ээлж нээгдлээ. Борлуулалтаа эхлүүлнэ үү.");
                      setScanStatus("success");
                    } catch (error: unknown) {
                      setScanMessage(error instanceof Error ? error.message : "Ээлж нээхэд алдаа гарлаа");
                      setScanStatus("not-found");
                    }
                  }}
                />
              ) : (
                <>
                  <p className="text-xs text-slate-500">Хаах үеийн бэлэн мөнгийг оруулна уу.</p>
                  {shiftRegisterMismatch && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
                      Энэ ээлж {shift.registerName || "өөр POS касс"} дээр нээгдсэн байна.
                      Хаалт хийхийн өмнө тухайн касс руу шилжинэ үү.
                    </div>
                  )}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-xs font-black text-slate-700">Задгай мөнгө тоолох</p>
                      <p className="text-xs font-black text-slate-900">{formatMoney(countedCashTotal)}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                      {CASH_DENOMINATIONS.map((denomination) => (
                        <label key={denomination} className="rounded-lg bg-white px-2 py-1.5">
                          <span className="block text-[10px] font-bold text-slate-400">
                            {formatMoney(denomination)}
                          </span>
                          <input
                            type="number"
                            min="0"
                            value={cashCounts[denomination] ?? ""}
                            onChange={(event) =>
                              setCashCounts((current) => ({
                                ...current,
                                [denomination]: Math.max(0, Math.floor(Number(event.target.value) || 0)),
                              }))
                            }
                            className="mt-1 h-7 w-full rounded-md border border-slate-200 px-2 text-sm font-bold outline-none focus:border-teal-400"
                            placeholder="0"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      ["Тооцоолсон", expectedCashPreview],
                      ["Тоолсон", closingCashPreview],
                      ["Зөрүү", closingDifferencePreview],
                    ].map(([label, value]) => (
                      <div key={String(label)} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p>
                        <p
                          className={`mt-1 text-sm font-black ${
                            label === "Зөрүү" && Number(value) !== 0
                              ? "text-rose-600"
                              : "text-slate-900"
                          }`}
                        >
                          {formatMoney(Number(value))}
                        </p>
                      </div>
                    ))}
                  </div>
                  <textarea
                    value={shiftCloseNote}
                    onChange={(event) => setShiftCloseNote(event.target.value.slice(0, 500))}
                    placeholder="Хаалтын тайлбар (сонголттой)"
                    rows={2}
                    className="w-full resize-none rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                  />
                  <div className="sticky bottom-0 -mx-5 flex flex-wrap gap-2 border-t border-slate-100 bg-white px-5 py-3">
                    {shiftError && (
                      <p role="alert" className="w-full rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm leading-6 text-rose-800">
                        {shiftError}
                      </p>
                    )}
                    <input
                      type="number"
                      min="0"
                      value={countedCashTotal > 0 ? String(countedCashTotal) : closingCashInput}
                      onChange={(e) => setClosingCashInput(e.target.value)}
                      placeholder="Хаах мөнгө ₮"
                      className="h-9 min-w-48 flex-1 rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                    />
                    <button
                      type="button"
                      disabled={shiftLoading || drawerLoading || shiftRegisterMismatch}
                      onClick={async () => {
                        try {
                          const activeCashCount = countedCashItems.some((item) => item.count > 0)
                            ? countedCashItems
                            : undefined;
                          const countedClosingCash = activeCashCount
                            ? countedCashTotal
                            : Number(closingCashInput) || 0;
                          const latestSummary = await refreshCashDrawerSummary();
                          if (!latestSummary) {
                            throw new Error("Хаалтын тооцоог шинэчилж чадсангүй");
                          }
                          const latestDifference = roundMoney(
                            countedClosingCash - latestSummary.expectedCash,
                          );
                          const confirmed = window.confirm(
                            [
                              "Ээлжийг хаах уу?",
                              `Тооцоолсон бэлэн: ${formatMoney(latestSummary.expectedCash)}`,
                              `Тоолсон бэлэн: ${formatMoney(countedClosingCash)}`,
                              `Зөрүү: ${formatMoney(latestDifference)}`,
                              Boolean(shiftSettlementTerminal(registerConfig, getEffectiveCardProvider(registerConfig)))
                                ? "Картын терминалын өдрийн нэгтгэлийг эхэлж хийнэ."
                                : "",
                            ]
                              .filter(Boolean)
                              .join("\n"),
                          );
                          if (!confirmed) return;
                          const termId = shiftSettlementTerminal(registerConfig, getEffectiveCardProvider(registerConfig));
                          await closeShiftFn(
                            countedClosingCash,
                            shiftCloseNote || undefined,
                            termId ?? undefined,
                            activeCashCount,
                          );
                          reloadShiftHistory();
                          setShowShiftPanel(false);
                          setShowPosSettings(false);
                          setShowCashDrawerPanel(false);
                          setShowShiftHistoryPanel(true);
                          setClosingCashInput("");
                          setShiftCloseNote("");
                          setCashCounts({});
                          setScanMessage("Өдрийн хаалт амжилттай хийгдлээ.");
                          setScanStatus("success");
                        } catch (error: unknown) {
                          setScanMessage(error instanceof Error ? error.message : "Ээлж хаахад алдаа гарлаа");
                          setScanStatus("not-found");
                        }
                      }}
                      className="h-9 px-4 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 disabled:opacity-50"
                    >
                      {shiftLoading || drawerLoading ? <Loader2 size={14} className="animate-spin" /> : "Хаах"}
                    </button>
                  </div>
                </>
              )}
        </PosDialog>
      )}

      {showCashDrawerPanel && registerConfig?.isActive && <CashDrawerPanel
        onClose={() => setShowCashDrawerPanel(false)}
        shift={shift}
        drawerLoading={drawerLoading}
        drawerEventSubmitting={drawerEventSubmitting}
        drawerSummary={drawerSummary}
        drawerError={drawerError}
        countedCashTotal={countedCashTotal}
        drawerEventType={drawerEventType}
        drawerEventAmount={drawerEventAmount}
        drawerEventNote={drawerEventNote}
        refreshCashDrawerSummary={refreshCashDrawerSummary}
        handleCreateDrawerEvent={handleCreateDrawerEvent}
        printCashDrawerReport={printCashDrawerReport}
        setDrawerEventType={setDrawerEventType}
        setDrawerEventAmount={setDrawerEventAmount}
        setDrawerEventNote={setDrawerEventNote}
      />}

      {showShiftHistoryPanel && registerConfig?.isActive && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-hidden bg-slate-950/45 p-4 backdrop-blur-sm sm:p-6">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="vendor-pos-shift-history-title"
            className="h-[calc(100dvh-2rem)] max-h-[780px] w-full max-w-[1400px] sm:h-[calc(100dvh-3rem)]"
          >
            <ShiftHistoryPanel
              shiftHistoryRange={shiftHistoryRange}
              setShiftHistoryRange={setShiftHistoryRange}
              reloadShiftHistory={reloadShiftHistory}
              setShowShiftHistoryPanel={setShowShiftHistoryPanel}
              shiftHistoryError={shiftHistoryError}
              shiftHistoryLoading={shiftHistoryLoading}
              shiftHistory={shiftHistory}
              selectedShiftHistoryId={selectedShiftHistoryId}
              setSelectedShiftHistoryId={setSelectedShiftHistoryId}
              selectedShiftHistory={selectedShiftHistory}
              shiftHistoryReceiptsLoading={shiftHistoryReceiptsLoading}
              shiftHistoryReceiptsError={shiftHistoryReceiptsError}
              shiftHistoryReceipts={shiftHistoryReceipts}
            />
          </div>
        </div>
      )}

      {creditBorrowerLinkChoice && <LegacyCreditBorrowerLinkDialog {...creditBorrowerLinkChoice} organizationId={organizationId}
        onClose={() => setCreditBorrowerLinkChoice(null)} onLinked={(result) => {
          setCreditSales(previous => applyConfirmedCreditBorrowerLink(previous, result));
          setCreditBorrowerLinkChoice(null); void reloadCreditSales(); void reloadCreditBorrowers();
          setScanStatus("success"); setScanMessage("Зээлийн мэдээлэл MGL бүртгэлтэй холбогдлоо. Зээлийн дүн өөрчлөгдөөгүй.");
        }} />}

      {creditPaymentHistoryOpen && <CreditPaymentHistoryDialog key={organizationId} organizationId={organizationId}
        onClose={() => setCreditPaymentHistoryOpen(false)} onPrint={payment => { printReceipt(creditPaymentHistoryReceipt(payment)); }} />}

      {creditRepaymentChoice && (
        <CreditRepaymentAmountDialog borrowerName={creditRepaymentChoice.borrowerName} balance={creditRepaymentChoice.totalDue}
          onClose={() => setCreditRepaymentChoice(null)} onConfirm={startCreditRepayment} />
      )}

      {view === "checkout" && registerConfig?.isActive !== false && (
        <PosCheckoutView
          organizationId={organizationId}
          lines={state.cart}
          totals={totals}
          paymentMethod={paymentMethod}
          cardPaymentMode={registerConfig?.cardPaymentMode}
          onChangeMethod={handlePaymentMethodChange}
          methodSwitchDisabled={methodSwitchDisabled || methodSwitch.resolving}
          methodSwitchMessage={methodSwitch.message}
          methodSwitchError={methodSwitch.error}
          paymentEntries={paymentEntries}
          qpayModal={qpayModal}
          statusMessage={scanMessage}
          statusTone={scanStatus}
          remaining={remaining}
          loyalty={loyalty}
          onLoyaltyChange={setLoyalty}
          onLookupLoyalty={lookupLoyalty}
          loyaltyRedeemSession={loyaltyRedeemSession}
          loyaltyRedeemLoading={loyaltyRedeemLoading}
          onRequestLoyaltyRedeemQr={requestLoyaltyRedeemQr}
          onRefreshLoyaltyRedeemSession={refreshLoyaltyRedeemSession}
          onClearLoyaltyRedeemSession={clearLoyaltyRedeemSession}
          creditBorrowers={creditBorrowers}
          onAddPayment={addPaymentEntry}
          cashTenderEnabled={!selectedCreditRepayment}
          repayingCredit={Boolean(selectedCreditRepayment)}
          splitPayment={splitPaymentMode}
          paymentFeedback={paymentFeedback}
          onCheckCard={(id) => { void checkCardPayment(id); }}
          onRequestQPay={requestQPay}
          onMarkQPayPaid={markQPayPaid}
          onRemovePayment={removePaymentEntry}
          onResetPayments={resetPaymentEntries}
          onFinalize={() => { if (!saleLoading && !autoFinalizingRef.current) setAutoCheckoutActive(true); }}
          onFinalizeCash={async (amount, cash) => {
            if (saleLoading || autoFinalizingRef.current || hasPendingPayment || amount !== remaining || remaining <= 0) return;
            if (!loyaltyReady) throw new Error("M Point мэдээллээ гүйцээх эсвэл ашиглахгүй сонголтыг сонгоно уу.");
            await addPaymentEntry("CASH", amount, undefined, cash);
            setAutoCheckoutActive(true);
          }}
          onAbandonPendingCardCheckout={!selectedCreditRepayment && !qpayModal && canArchivePendingCardCheckout(paymentEntries)
            ? () => archiveCurrentPaidCardCheckout(true) : undefined}
          abandonPendingCardDisabled={qpayCreating || saleLoading || autoFinalizing || isCardProcessing || creditRepaymentSubmitting}
          onArchivePaidCardCheckout={!selectedCreditRepayment && !qpayModal && canArchivePaidCardCheckout(paymentEntries)
            ? () => { void archiveCurrentPaidCardCheckout(); } : undefined}
          qrActionDisabled={qpayCreating || saleLoading || autoFinalizing || isCardProcessing || methodSwitch.resolving}
          deferPendingQrDisabled={qpayCreating || saleLoading || autoFinalizing || isCardProcessing || creditRepaymentSubmitting}
          onDeferPendingQrCheckout={canDeferPendingQrCheckout(paymentEntries, Boolean(selectedCreditRepayment))
            ? deferCurrentPendingQrCheckout : undefined}
          archivingPaidCardCheckout={deferringCheckout}
          finalizationBlocker={finalizationBlocker}
          canFinalize={canFinalizeSale}
          onBack={() => {
            clearProgressTicker();
            setAutoCheckoutActive(false);
            setView("register");
          }}
          onCancelCheckout={cancelCheckoutAndClearCart}
          pendingCardCancellation={getEffectiveCardProvider(registerConfig) === "ANDROID_PGW" && unresolvedCardPayment}
          cancelDisabled={getEffectiveCardProvider(registerConfig) === "ANDROID_PGW" && unresolvedCardPayment
            ? qpayCreating || saleLoading || autoFinalizing || creditRepaymentSubmitting || isCancellingCard
            : undefined}
          disabled={deferringCheckout || qpayCreating || saleLoading || autoFinalizing || creditRepaymentSubmitting || state.cart.length === 0 || isCardProcessing || methodSwitch.pending || methodSwitch.resolving}
        />
      )}

      {successOverlay.visible && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center overscroll-contain bg-black/45 backdrop-blur-[1px] pointer-events-none">
          <div className="rounded-3xl border border-emerald-300/60 bg-emerald-500/15 px-10 py-8 text-center shadow-2xl">
            <CheckCircle2 className="mx-auto h-24 w-24 text-emerald-400" strokeWidth={2.4} />
            <p className="mt-4 text-3xl font-black tracking-tight text-emerald-300">Гүйлгээ бүртгэгдлээ</p>
            <p className="mt-1 text-sm font-semibold text-emerald-100/90">{successOverlay.text}</p>
          </div>
        </div>
      )}

      {isCardProcessing && terminalNeedsWaitingOverlay(getEffectiveCardProvider(registerConfig)) && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center overscroll-contain bg-black/50 backdrop-blur-[2px]">
          <div className="rounded-3xl border border-blue-300/40 bg-white px-10 py-8 text-center shadow-2xl w-80">
            <Loader2 className="mx-auto h-14 w-14 animate-spin text-blue-500" />
            <p className="mt-4 text-lg font-bold text-slate-900">Картаар төлж байна</p>
            {cardWaitDeadline !== null && <CardPaymentCountdown key={cardWaitDeadline}
              deadline={cardWaitDeadline} className="mt-4 text-blue-600" />}
            <p role="status" className="mt-1 text-sm text-slate-500">{getEffectiveCardProvider(registerConfig) === "ANDROID_PGW" && pgwCancellationMessage
              ? pgwCancellationMessage
              : minuCancellationRequested ? "Терминалын Cancel товчийг дарна уу. Цуцлалтын хариуг хүлээж байна."
              : "Терминал дээр карт уншуулна уу"}</p>
            <button
              type="button"
              onClick={() => {
                if (getEffectiveCardProvider(registerConfig) === "MINU_AGENT") setMinuCancellationRequested(true);
                else void handleCancelCardPayment();
              }}
              disabled={isCancellingCard || (getEffectiveCardProvider(registerConfig) !== "ANDROID_PGW" && (minuCancellationRequested || methodSwitch.pending || methodSwitch.resolving))}
              className="mt-6 inline-flex items-center gap-2 rounded-xl border border-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              {isCancellingCard ? <Loader2 size={14} className="animate-spin" /> : null}
              Цуцлах
            </button>
            {methodSwitch.message && <p role="status" className="mt-3 text-xs leading-5 text-slate-600">{methodSwitch.message}</p>}
          </div>
        </div>
      )}

      <div className={`${registerLayout.toolbar} rounded-xl border border-slate-200 bg-white shadow-sm`}>
        <div className="flex h-full items-center gap-1">
          {(
            [
              { id: "register", label: "Борлуулалт" },
              { id: "history", label: "Борлуулалтын түүх" },
              { id: "shift", label: "Өдрийн хаалт" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                if (tab.id === "shift") {
                  setSalesHistoryOpen(false);
                  setShowShiftPanel(true);
                  setShowShiftHistoryPanel(true);
                  setShowCashDrawerPanel(false);
                  reloadShiftHistory();
                } else {
                  setShowShiftPanel(false);
                  setShowShiftHistoryPanel(false);
                  setShowCashDrawerPanel(false);
                  if (tab.id === "history") {
                    setSalesHistoryOpen(true);
                    reloadReceiptHistory();
                  } else {
                    setSalesHistoryOpen(false);
                    setView("register");
                  }
                }
              }}
              className={`h-8 rounded-lg px-2.5 text-xs font-bold transition-colors ${
                (tab.id === "shift" ? showShiftHistoryPanel : tab.id === "history" ? salesHistoryOpen : !salesHistoryOpen && !showShiftHistoryPanel)
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-950"
              }`}
            >
              {tab.label}
            </button>
          ))}

        </div>

        <div className="flex min-w-0 items-center gap-2">
          <VendorNavigationActions />
          <CashBalanceBadge
            balance={drawerSummary?.shift.id === shift?.id ? drawerSummary?.expectedCash ?? null : null}
            hasShift={Boolean(shift?.id)}
            loading={drawerLoading}
            error={drawerError}
            onRefresh={() => { void refreshCashDrawerSummary(); }}
          />
          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-slate-600">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Онлайн
          </span>
          <button
            type="button"
            onClick={() => setShowPosSettings(true)}
            aria-haspopup="dialog"
            aria-expanded={showPosSettings}
            className={`flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-bold transition-colors ${
              showPosSettings
                ? "bg-slate-900 text-white"
                : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Settings size={15} />
            Тохиргоо
          </button>
        </div>
      </div>

      {showCardRecovery && registerConfig && (
        <CardPaymentRecoveryDialog registerId={registerConfig.id} amount={totals.grandTotal} onVerified={attachRecoveredCard} onClose={() => setShowCardRecovery(false)} />
      )}

      {showPosSettings && (
        <PosSettingsDialog onClose={() => setShowPosSettings(false)}>
          <PosSettingsMenu
            branchName={registerConfig?.branch.name ?? "Салбар"}
            registerName={registerConfig?.name ?? "POS"}
            displayOpened={displayOpened}
            shiftLabel={shift ? `Нээлттэй · ${formatDateTime(shift.openedAt)}` : blockingShift ? `Өөр кассчны ээлж · ${blockingShift.cashierName}` : "Ээлж нээж, эхлэх мөнгө бүртгэх"}
            ebarimtEnabled={effectiveEbarimtEnabled}
            checkingEbarimt={checkingEbarimt}
            disabled={!registerConfig?.isActive || saleLoading || isCardProcessing}
            onDrawer={() => {
              setDrawerEventType("PAID_OUT");
              setShowCashDrawerPanel(true);
              if (shift?.id) void refreshCashDrawerSummary();
            }}
            onDisplay={() => setShowCustomerDisplaySettings(true)}
            onShift={() => {
              setShowShiftHistoryPanel(false);
              setShowShiftPanel(true);
              void loadShift();
              if (shift?.id) void refreshCashDrawerSummary();
            }}
            onCheckEbarimt={() => { void checkEbarimtConnection(); }}
            onRecoverCard={() => {
              setShowPosSettings(false);
              setShowCardRecovery(true);
            }}
            recoveryDisabled={!registerConfig?.isActive || !shift?.id || !shiftReady || shiftRegisterMismatch || Boolean(selectedCreditRepayment) || paymentEntries.length > 0 || !state.cart.length || totals.grandTotal <= 0 || checkoutStarting || creditRepaymentSubmitting || autoFinalizing}
          />

      {scanMessage && (
        <div
          className={`shrink-0 rounded-xl border px-3 py-2 text-sm shadow-sm ${
            scanStatus === "success"
              ? "border-emerald-200 bg-emerald-50"
              : scanStatus === "not-found"
                ? "border-amber-200 bg-amber-50"
                : "border-slate-200 bg-white"
          }`}
        >
          <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">POS status</p>
          <p className="mt-0.5 whitespace-pre-wrap break-words font-semibold text-slate-900">{scanMessage}</p>
        </div>
      )}

        </PosSettingsDialog>
      )}

      {showCustomerDisplaySettings && (
        <CustomerDisplayDialog
          theme={customerDisplayTheme}
          opened={displayOpened}
          onThemeChange={updateCustomerDisplayTheme}
          onOpenDisplay={openCustomerDisplay}
          onClose={() => setShowCustomerDisplaySettings(false)}
        />
      )}

      {salesHistoryOpen && <CurrentShiftHistory receipts={receiptHistory} selectedReceipt={receiptForPreview} register={registerConfig} loading={receiptHistoryLoading} error={receiptHistoryError} onSelect={setSelectedReceiptId} onRefresh={reloadReceiptHistory} onVoided={handleReceiptVoided} onClose={() => setSalesHistoryOpen(false)} />}

      <div className={registerLayout.workspace}>
        <section className={registerLayout.column}>

          <div className="rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
            <div className="hidden mb-3 flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <ScanLine size={20} />
                </div>
                <div>
                  <h1 className="text-base font-black text-slate-950">Barcode уншуулах</h1>
                  <p className="text-xs font-medium text-slate-500">Уншуулсан бараа сагсанд шууд нэмэгдэнэ</p>
                </div>
              </div>
              <div
                className={`min-w-56 rounded-xl border px-3 py-2 ${
                  scanStatus === "success"
                    ? "border-emerald-200 bg-emerald-50"
                    : scanStatus === "not-found"
                      ? "border-amber-200 bg-amber-50"
                      : "border-slate-200 bg-slate-50"
                }`}
              >
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Scanner</p>
                <p className="truncate text-sm font-bold text-slate-900">{scanMessage || "Бэлэн"}</p>
              </div>
            </div>

          <form
            onSubmit={handleManualSubmit}
            className={registerLayout.scanner}
          >
            <div className="relative">
              <Barcode size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                ref={scannerInputRef}
                autoFocus
                defaultValue=""
                onChange={(event) => {
                  keyBufferRef.current = event.currentTarget.value;
                  lastKeyTsRef.current = Date.now();
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  event.stopPropagation();
                  const code = event.currentTarget.value;
                  event.currentTarget.value = "";
                  keyBufferRef.current = "";
                  lastKeyTsRef.current = 0;
                  processScan(code);
                }}
                placeholder="Barcode уншуулах эсвэл гараар оруулах"
                className="h-9 w-full rounded-lg border-2 border-blue-500 bg-white pl-9 pr-2 text-xs font-bold tracking-wide text-slate-950 outline-none transition focus:ring-4 focus:ring-blue-100"
              />
            </div>
            <div className={registerLayout.scannerActions}>
              <button
                type="button"
                onClick={() => {
                  keyBufferRef.current = "";
                  lastKeyTsRef.current = 0;
                  if (scannerInputRef.current) scannerInputRef.current.value = "";
                  setLastScannedCode("");
                  setScanMessage("");
                  setScanStatus("idle");
                  scannerInputRef.current?.focus();
                }}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-600 shadow-sm transition hover:bg-slate-50"
              >
                Цэвэрлэх
              </button>
              <button
                type="submit"
                className="h-9 rounded-lg bg-blue-600 px-2.5 text-xs font-black text-white shadow-sm transition hover:bg-blue-700"
              >
                Унших
              </button>
            </div>
          </form>
          </div>

          <div
            className={`hidden rounded-xl border px-4 py-2.5 items-center justify-between ${
              scanStatus === "success"
                ? "border-emerald-200 bg-emerald-50"
                : scanStatus === "not-found"
                  ? "border-amber-200 bg-amber-50"
                  : "border-slate-200 bg-slate-50"
            }`}
          >
            <div>
              <p className="text-xs font-semibold text-slate-500">Scanner feedback</p>
              <p className="text-sm text-slate-800">Сүүлд уншсан: {lastScannedCode || "-"}</p>
              <p className="text-sm font-medium text-slate-900">{scanMessage || "Scanner бэлэн"}</p>
            </div>
            {scanStatus === "success" ? (
              <CheckCircle2 className="text-emerald-600" size={18} />
            ) : scanStatus === "not-found" ? (
              <AlertTriangle className="text-amber-600" size={18} />
            ) : (
              <Info className="text-slate-500" size={18} />
            )}
          </div>

          <div className="hidden rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Scan result</p>
            {selectedByCode ? (
              <>
                <h2 className="mt-1 text-base font-bold text-slate-900">{selectedByCode.name}</h2>
                <p className="text-xs text-slate-600 mt-1">
                  Barcode / SKU: {selectedByCode.barcode || selectedByCode.sku}
                </p>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-white border border-slate-200 px-3 py-2">
                    <p className="text-[11px] uppercase tracking-wider text-slate-500">Үнэ</p>
                    <p className="mt-1 text-xl font-black text-emerald-700">
                      ₮ {selectedByCode.price.toLocaleString()}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white border border-slate-200 px-3 py-2">
                    <p className="text-[11px] uppercase tracking-wider text-slate-500">Нөөц</p>
                    <p className="mt-1 text-xl font-black text-slate-800">
                      {formatPosQuantity(
                        selectedByCode.stockQty,
                        selectedByCode.measureUnit,
                      )}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const result = addRegisterProduct(selectedByCode);
                    if (!result.ok) {
                      setScanMessage(`Нөөц хүрэлцэхгүй: ${selectedByCode.name}`);
                      setScanStatus("not-found");
                    }
                  }}
                  disabled={
                    selectedByCode.stockQty <= 0 ||
                    (state.cart.find((line) => line.productId === selectedByCode.id)?.qty ?? 0) >=
                      selectedByCode.stockQty
                  }
                  className="mt-3 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {selectedByCode.stockQty <= 0
                    ? "Нөөц дууссан"
                    : (state.cart.find((line) => line.productId === selectedByCode.id)?.qty ?? 0) >=
                          selectedByCode.stockQty
                      ? "Нөөц хүрсэн"
                      : "Сагсанд нэмэх"}
                </button>
              </>
            ) : (
              <div className="mt-2 rounded-xl border border-dashed border-slate-300 bg-white px-3 py-4 text-sm text-slate-500">
                Barcode эсвэл SKU
              </div>
            )}
          </div>

          <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
            <div className="mb-1.5 flex shrink-0 flex-col gap-1.5">
              <div>
                <h2 className="sr-only">
                  {listMode === "products" ? "Барааны жагсаалт" : "Зээлийн жагсаалт"}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {listMode === "products"
                    ? `${products.length} бараанаас ${filtered.length} харагдаж байна`
                    : `${filteredCreditGroups.length} зээлдэгч, ${filteredCreditRowCount} бараа байна`}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
                <button
                  type="button"
                  onClick={() => setListMode("products")}
                  className={`inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-[11px] font-black transition ${
                    listMode === "products"
                      ? "bg-white text-blue-700 shadow-sm"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <Barcode size={14} />
                  <span className="truncate">Барааны жагсаалт</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setListMode("credits");
                    void reloadCreditSales();
                  }}
                  className={`inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-[11px] font-black transition ${
                    listMode === "credits"
                      ? "bg-white text-amber-700 shadow-sm"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <HandCoins size={14} />
                  <span className="truncate">Зээлийн жагсаалт</span>
                </button>
              </div>


              {listMode === "credits" && <button type="button" onClick={() => setCreditPaymentHistoryOpen(true)}
                className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">Төлөлтийн түүх · Баримт дахин хэвлэх</button>}

              <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={listMode === "products" ? "Barcode, SKU, нэрээр хайх" : "Зээлдэгч, утас, бараагаар хайх"}
                  className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs font-semibold outline-none transition focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-100"
                />
              </div>
              <button
                type="button"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                <Filter size={15} />
                Шүүлтүүр
              </button>
              <button
                type="button"
                onClick={listMode === "products" ? reloadProducts : () => void reloadCreditSales()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                <RefreshCw size={15} className={listMode === "products" && refreshing ? "animate-spin" : ""} />
                Сэргээх
              </button>
              </div>
            </div>


            {listMode === "products" && (
            <div className="mb-1 flex shrink-0 items-center gap-1 overflow-x-auto pb-1">
              {categories.map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => setSelectedCategory(category)}
                  className={`h-6 shrink-0 rounded-md px-2 text-[10px] font-bold transition-colors ${
                    selectedCategory === category
                      ? "bg-blue-600 text-white"
                      : "bg-white text-slate-600 hover:bg-slate-50 border border-slate-200"
                  }`}
                >
                  {category}
                </button>
              ))}
            </div>
            )}

            {listMode === "credits" ? (
              creditSalesLoading ? (
                <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border border-slate-200 bg-slate-50">
                  <Loader2 className="animate-spin text-slate-400" size={20} />
                </div>
              ) : creditSalesError ? (
                <div className="rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
                  {creditSalesError}
                </div>
              ) : filteredCreditGroups.length === 0 ? (
                <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center">
                  <div>
                    <p className="text-sm font-bold text-slate-700">Зээл олдсонгүй</p>
                    <p className="mt-1 text-xs text-slate-500">Зээлдэгчийн нэр, утас эсвэл бараагаар хайгаарай</p>
                  </div>
                </div>
              ) : (
                <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-amber-200">
                  <table className="min-w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-amber-50 text-[10px] font-black uppercase tracking-wide text-amber-700">
                      <tr>
                        <th className="w-12 px-2 py-2">№</th>
                        <th className="px-2 py-2">Зээлдэгч</th>
                        <th className="px-2 py-2">Зээлсэн бараа</th>
                        <th className="px-2 py-2 text-right">Тоо</th>
                        <th className="px-2 py-2 text-right">Дүн</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100">
                      {filteredCreditGroups.map((group, groupIndex) => {
                        const selectedCreditIds =
                          selectedCreditRepayment?.creditIds ||
                          (selectedCreditRepayment ? [selectedCreditRepayment.id] : []);
                        const isExpanded =
                          expandedCreditCustomerKey === group.key ||
                          selectedCreditIds.some((creditId) => group.creditIds.has(creditId));
                        const totalQty = group.rows.reduce((sum, row) => sum + row.line.qty, 0);
                        const quantityUnits = new Set(
                          group.rows.map((row) => row.line.measureUnit || "pcs"),
                        );
                        const totalQtyLabel =
                          quantityUnits.size === 1
                            ? formatPosQuantity(totalQty, quantityUnits.values().next().value)
                            : "Холимог";

                        return (
                          <Fragment key={group.key}>
                            <tr
                              role="button"
                              tabIndex={0}
                              onClick={() =>
                                setExpandedCreditCustomerKey(isExpanded ? null : group.key)
                              }
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  setExpandedCreditCustomerKey(isExpanded ? null : group.key);
                                }
                              }}
                              className="cursor-pointer bg-amber-50/50 transition hover:bg-amber-100/70"
                            >
                              <td className="px-2 py-3 font-black text-amber-700">
                                <span className="inline-flex items-center gap-1">
                                  {isExpanded ? <MinusCircle size={14} /> : <PlusCircle size={14} />}
                                  {groupIndex + 1}
                                </span>
                              </td>
                              <td className="px-2 py-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-black text-slate-950">{group.borrowerName}</span>
                                  <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-black text-amber-700 ring-1 ring-amber-200">
                                    {group.creditCount} зээл
                                  </span>
                                </div>
                                <CreditBorrowerConnection
                                  borrowerUserId={group.borrowerUserId}
                                  phone={group.borrowerPhone}
                                  fallback={group.employeeName}
                                  canLink={canLinkLegacyCredit}
                                  disabled={creditRepaymentSubmitting || paymentEntries.length > 0}
                                  onLink={() => openLegacyCreditBorrowerLink(group)}
                                />
                              </td>
                              <td className="px-2 py-3 font-semibold text-slate-600">
                                {group.rows.length} мөр
                              </td>
                              <td className="px-2 py-3 text-right font-black tabular-nums text-slate-900">
                                {totalQtyLabel}
                              </td>
                              <td className="px-2 py-3 text-right">
                                <p className="font-black tabular-nums text-amber-700">
                                  {formatMoney(group.totalDue)}
                                </p>
                                <p className="text-[10px] font-semibold text-amber-700">Нийт төлөх үлдэгдэл</p>
                                <p className="text-[10px] font-semibold text-slate-400">
                                  Хүү: {formatMoney(group.totalInterest)}
                                </p>
                                {group.creditCount > 1 && (
                                  <button
                                    type="button"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      handleSelectCreditGroupRepayment(group);
                                    }}
                                    disabled={creditRepaymentSubmitting}
                                    className="mt-2 inline-flex items-center justify-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-black text-amber-700 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                                  >
                                    <HandCoins size={13} />
                                    Нийт төлөх
                                  </button>
                                )}
                              </td>
                            </tr>
                            {isExpanded &&
                              group.rows.map(({ credit, line }, rowIndex) => (
                                <tr
                                  key={`${credit.id}:${line.id}`}
                                  onClick={() => handleSelectCreditRepayment(credit)}
                                  className={`cursor-pointer transition ${
                                    selectedCreditIds.includes(credit.id)
                                      ? "bg-blue-50"
                                      : "hover:bg-slate-50"
                                  }`}
                                >
                                  <td className="px-2 py-2.5 font-semibold text-slate-400">
                                    {groupIndex + 1}.{rowIndex + 1}
                                  </td>
                                  <td className="px-2 py-2.5 font-mono text-[11px] text-slate-500">
                                    <p>{credit.receiptNo}</p>
                                    <p className="mt-0.5">{formatDateTime(credit.createdAt)}</p>
                                  </td>
                                  <td className="px-2 py-2.5">
                                    <p className="font-black text-slate-900">{line.productName}</p>
                                    <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                                      {line.productSku || line.productId}
                                    </p>
                                  </td>
                                  <td className="px-2 py-2.5 text-right font-black tabular-nums text-slate-900">
                                    {formatPosQuantity(line.qty, line.measureUnit)}
                                  </td>
                                  <td className="px-2 py-2.5 text-right">
                                    <CreditLineAmount line={line} onRepay={() => handleSelectCreditRepayment(credit)} />
                                  </td>
                                </tr>
                              ))}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            ) : loading ? (
              <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border border-slate-200 bg-slate-50">
                <Loader2 className="animate-spin text-slate-400" size={20} />
              </div>
            ) : error && !hasSnapshot ? (
              <div className="rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
                {error}
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center">
                <div>
                  <p className="text-sm font-bold text-slate-700">Бараа олдсонгүй</p>
                  <p className="mt-1 text-xs text-slate-500">Нэр, SKU эсвэл barcode-оо шалгаарай</p>
                  <p className="mt-1 text-xs text-slate-500">Идэвхгүй бараа POS кассанд харагдахгүй. Бараа цэснээс төлөвийг нь шалгана уу.</p>
                </div>
              </div>
            ) : (
              <PosProductList
                products={filtered}
                cartLines={state.cart}
                onAdd={(product) => {
                  const result = addRegisterProduct(product);
                  if (!result.ok) {
                    setScanMessage(`Нөөц хүрэлцэхгүй: ${product.name}`);
                    setScanStatus("not-found");
                  }
                }}
              />
            )}
          </div>
        </section>

        <section ref={paymentSectionRef} className={registerLayout.column}>
          {hasEmployeePricing(organizationId) && (
            <EmployeePricePanel
              request={posRequest}
              organizationId={organizationId}
              registerId={registerConfig?.id}
              shiftId={shift?.id}
              cart={state.cart}
              disabled={Boolean(state.cart[0]?.clubMembership) || view !== "register" || state.cart.length === 0 || paymentEntries.length > 0 || checkoutStarting || saleLoading || isCardProcessing || autoFinalizing || Boolean(selectedCreditRepayment)}
              onBusyChange={setEmployeePriceChecking}
              onChange={(cart, saleId) => {
                clientSaleIdRef.current = saleId;
                dispatch({ type: "restore-cart", payload: cart });
              }}
            />
          )}
          <ClubMembershipPanel request={posRequest} key={recoveryScope} organizationId={organizationId}
            membership={state.cart[0]?.clubMembership}
            disabled={Boolean(state.cart[0]?.employeePricing) || employeePriceChecking || view !== "register" || state.cart.length === 0 || paymentEntries.length > 0 || checkoutStarting || saleLoading || isCardProcessing || autoFinalizing || Boolean(selectedCreditRepayment)}
            onChange={membership => dispatch({ type: "set-club-membership", payload: membership })} />
            <PosCartPanel
              className="flex-1"
              lines={state.cart}
              totals={totals}
              onSetPrice={
                multiPriceEnabled
                  ? (productId, priceType, unitPrice) => {
                      if (blockQPayCartMutation()) return;
                      dispatch({
                        type: "set-price",
                        payload: { productId, priceType, unitPrice },
                      });
                    }
                  : undefined
              }
              onClear={() => {
                if (
                  canArchiveMissingCardCheckout(paymentEntries, missingCardAttemptIds) ||
                  qpayCreatingRef.current ||
                  paymentEntries.some(
                    (item) => item.method === "QR" && item.invoiceId,
                  )
                ) {
                  void cancelCheckoutAndClearCart();
                  return;
                }
                if (blockQPayCartMutation()) return;
                dispatch({ type: "clear-cart" });
                resetCreditRepaymentMode();
              }}
              onRemove={(productId) => {
                if (blockQPayCartMutation()) return;
                if (selectedCreditRepayment) {
                  dispatch({ type: "clear-cart" });
                  resetCreditRepaymentMode();
                  return;
                }
                dispatch({ type: "remove-line", payload: productId });
              }}
              onSetQty={(productId, qty) => {
                if (blockQPayCartMutation()) return;
                if (selectedCreditRepayment) return;
                if (qty <= 0) {
                  dispatch({ type: "remove-line", payload: productId });
                  return;
                }
                dispatch({ type: "set-qty", payload: { productId, qty } });
              }}
            />

            {saleError && (
              <div className="rounded-xl border border-rose-100 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700">
                {saleError}
              </div>
            )}

            {effectiveEbarimtEnabled && <ReceiptBuyerChoice company={companyReceipt} onChange={setCompanyReceipt} disabled={saleLoading || hasPendingPayment || paymentEntries.length > 0} />}
            <details className="shrink-0 rounded-xl border border-slate-200 bg-white shadow-sm">
              <summary className="cursor-pointer px-2.5 py-1.5 text-[11px] font-bold text-blue-600">eBarimt · {ebarimtStatusText}</summary>
              <div className="max-h-44 overflow-y-auto p-2.5">

                {receiptForPreview?.ebarimt?.status === "SUCCESS" && receiptForPreview.ebarimt.qrData ? (
                  <>
                    <div className="mb-2 flex items-center justify-between gap-3 text-xs">
                      <span className="text-slate-500">Баримтын дугаар:</span>
                      <span className="font-black text-emerald-600">
                        {receiptForPreview.ebarimt.lottery || receiptForPreview.ebarimt.billId || receiptForPreview.receiptNo}
                      </span>
                      <span className="rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-black text-emerald-700">
                        Амжилттай
                      </span>
                    </div>
                    <div className="grid grid-cols-[130px_minmax(0,1fr)] gap-3">
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-center">
                        <p className="mb-1 text-[11px] font-bold text-slate-600">E-barimt QR</p>
                        <div className="inline-flex rounded bg-white p-1">
                          <QRCodeSVG value={receiptForPreview.ebarimt.qrData} size={104} level="M" includeMargin />
                        </div>
                        <p className="mt-1 text-[10px] leading-tight text-slate-500">
                          Энэ баримтыг ebarimt апп-аар уншуулна уу.
                        </p>
                      </div>
                      <div className="space-y-1.5 text-xs text-slate-600">
                        <div className="flex justify-between gap-2">
                          <span>ДДТД:</span>
                          <span className="text-right font-semibold text-slate-900">
                            {receiptForPreview.ebarimt.billId || "-"}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>Касс:</span>
                          <span className="text-right font-semibold text-slate-900">{registerConfig?.name ?? "POS"}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>Кассчин:</span>
                          <span className="text-right font-semibold text-slate-900">{receiptForPreview.cashierName}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>Салбар:</span>
                          <span className="text-right font-semibold text-slate-900">{receiptForPreview.branchName}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>Огноо:</span>
                          <span className="text-right font-semibold text-slate-900">
                            {new Date(receiptForPreview.createdAt).toLocaleString("mn-MN")}
                          </span>
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="flex min-h-12 items-center justify-between gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4">
                    <p className="text-sm font-black text-slate-700">eBarimt QR код</p>
                    <p className="truncate text-right text-xs font-semibold text-slate-500">
                      {ebarimtStatusText}
                    </p>
                  </div>
                )}
              </div>
            </details>

            <PosPaymentPanel
              onStartSplitPayment={() => { void openCheckout("CARD", true); }}
              splitDisabled={Boolean(selectedCreditRepayment) || paymentEntries.some((entry) => entry.method === "CREDIT")}
              onStartPayment={(method) => { void openCheckout(method); }}
              disabled={
                state.cart.length === 0 ||
                checkoutStarting ||
                saleLoading ||
                creditRepaymentSubmitting ||
                isCardProcessing ||
                autoFinalizing ||
                registerConfig?.isActive === false
              }
            />
        </section>
      </div>
      </div>
    </div>
    {restockProduct && <RestockProductDialog
      key={restockProduct.id}
      product={restockProduct}
      registerId={registerConfig?.id}
      onClose={() => { setRestockProduct(null); requestAnimationFrame(() => scannerInputRef.current?.focus()); }}
      onRestocked={(product) => {
        setRestockProduct(null);
        const result = addRegisterProduct(product);
        reloadProducts();
        setScanStatus(result.ok ? "success" : "not-found");
        setScanMessage(result.ok ? `Нөөц нэмээд сагсанд орууллаа: ${product.name}` : "Нөөц шинэчлэгдлээ. Сагс болон төлбөрөө шалгана уу.");
        setSearchInput("");
        if (scannerInputRef.current) scannerInputRef.current.value = "";
        requestAnimationFrame(() => scannerInputRef.current?.focus());
      }}
    />}
    <UnknownBarcodeDialog
      open={unknownBarcode.isOpen}
      barcode={unknownBarcode.barcode}
      organizationId={organizationId}
      suggestions={unknownBarcode.suggestions}
      lookupLoading={unknownBarcode.loading}
      lookupError={unknownBarcode.lookupError}
      onClose={unknownBarcode.close}
      onCreated={handleRegisteredProduct}
    />
    </>
  );
}
