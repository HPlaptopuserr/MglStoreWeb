"use client";

import { useState, type ReactNode } from "react";
import type { PaymentFeedback } from "../types/payment-status.types";
import { SplitPaymentPlanner } from "./SplitPaymentPlanner";
import { CheckoutPaymentNotice } from "./CheckoutPaymentNotice";
import { CheckoutPaymentError } from "./CheckoutPaymentError";
import { CheckoutPaymentAmount } from "./CheckoutPaymentAmount";
import { CheckoutPaymentLedger } from "./CheckoutPaymentLedger";
import { checkoutPaymentAmount } from "../utils/checkout-payment-amount";
import {
  ChevronRight,
  X,
  Banknote,
  CreditCard,
  HandCoins,
  QrCode,
  RefreshCw,
} from "lucide-react";
import type {
  CartLine,
  CartTotals,
  PosCreditBorrower,
  SaleCreditPaymentMeta,
} from "../types/pos.types";
import type { PaymentMethod } from "../constants/payment-methods";
import { CheckoutQPayPanel } from "./CheckoutQPayPanel";
import { CheckoutLoyaltyPanel } from "./CheckoutLoyaltyPanel";
import {
  PAYMENT_SHORTCUTS,
  PAYMENT_METHODS,
  paymentMethodForKey,
} from "../constants/payment-methods";
import { CreditPaymentDialog } from "./CreditPaymentDialog";
import { formatPosQuantity, summarizeCashPayments, type CashPaymentDetails } from "@mgl/types";
import { CashPaymentPanel } from "./CashPaymentPanel";
import { PaymentKeypad } from "./PaymentKeypad";
import { useCashPayment } from "../hooks/useCashPayment";

export type PosCheckoutProps = {
  cardTerminalRelease?: ReactNode;
  organizationId: string;
  lines: CartLine[];
  totals: CartTotals;
  paymentMethod: PaymentMethod;
  cardPaymentMode?: "MANUAL" | "API";
  onChangeMethod: (m: PaymentMethod) => void;
  methodSwitchDisabled?: boolean;
  methodSwitchMessage?: string;
  methodSwitchError?: boolean;
  paymentEntries: CheckoutPaymentEntry[];
  qpayModal?: CheckoutQPayInvoice | null;
  statusMessage?: string;
  statusTone?: "idle" | "success" | "not-found";
  remaining: number;
  onAddPayment: (
    method: PaymentMethod,
    amount: number,
    credit?: SaleCreditPaymentMeta,
    cash?: CashPaymentDetails,
  ) => void | Promise<void>;
  onRequestQPay: (amount: number) => void | Promise<void>;
  onMarkQPayPaid: (id: string) => void;
  onRemovePayment: (id: string) => void | Promise<void>;
  onResetPayments: () => void | Promise<void>;
  onFinalize: () => void;
  onFinalizeCash: (
    amount: number,
    cash: CashPaymentDetails,
  ) => void | Promise<void>;
  canFinalize: boolean;
  finalizing?: boolean;
  chooseReceiptBuyer?: boolean;
  finalizationBlocker?: string | null;
  onBack: () => void;
  onCancelCheckout: () => void | Promise<void>;
  pendingCardCancellation?: boolean;
  cancelDisabled?: boolean;
  disabled?: boolean;
  transactionId?: string;
  loyalty: CheckoutLoyaltyState;
  onLoyaltyChange: (next: CheckoutLoyaltyState) => void;
  onLookupLoyalty: () => void;
  loyaltyRedeemSession?: CheckoutLoyaltyRedeemSession | null;
  loyaltyRedeemLoading?: boolean;
  onRequestLoyaltyRedeemQr: (redeemPoints: number) => void | Promise<void>;
  onRefreshLoyaltyRedeemSession: () => void | Promise<void>;
  onClearLoyaltyRedeemSession: () => void;
  creditBorrowers?: PosCreditBorrower[];
  cashTenderEnabled?: boolean;
  repayingCredit?: boolean;
  splitPayment?: boolean;
  paymentFeedback?: PaymentFeedback;
  onCheckCard?: (id: string) => void;
  onArchivePaidCardCheckout?: () => void;
  onAbandonPendingCardCheckout?: () => Promise<void>;
  abandonPendingCardDisabled?: boolean;
  onDeferPendingQrCheckout?: () => void | Promise<void>;
  deferPendingQrDisabled?: boolean;
  qrActionDisabled?: boolean;
  archivingPaidCardCheckout?: boolean;
};

export type CheckoutPaymentEntry = {
  id: string;
  method: PaymentMethod;
  amount: number;
  status: "confirmed" | "pending";
  attemptId?: string;
  invoiceId?: string;
  transactionId?: string;
  credit?: SaleCreditPaymentMeta;
  cash?: CashPaymentDetails;
};

export type CheckoutQPayInvoice = {
  open: boolean;
  invoiceId: string;
  amount: number;
  qrText: string;
  qrImage: string;
  expiresAt: string;
};

export type CheckoutLoyaltyState = {
  mode: "NONE" | "EARN" | "REDEEM";
  phone: string;
  lookupLoading: boolean;
  lookupError: string;
  found: boolean;
  customerName?: string | null;
  balance: number;
  earnRate: number;
  membershipBadge: "NONE" | "STANDARD" | "MEMBER";
  redeemPoints: number;
};

export type CheckoutLoyaltyRedeemSession = {
  id: string;
  token: string;
  qrPayload: string;
  status: "PENDING" | "CONFIRMED" | "CONSUMED" | "EXPIRED" | "CANCELLED";
  phone: string;
  customerName?: string | null;
  balance: number;
  requestedPoints: number;
  saleTotal: number;
  expiresAt: string;
  confirmedAt?: string | null;
};

const PAYMENT_OPTIONS = PAYMENT_METHODS;

export function PosCheckoutView({
  cardTerminalRelease,
  organizationId,
  lines,
  totals,
  paymentMethod,
  cardPaymentMode,
  onChangeMethod,
  methodSwitchDisabled,
  methodSwitchMessage,
  methodSwitchError,
  paymentEntries,
  qpayModal,
  statusMessage,
  statusTone = "idle",
  remaining,
  onAddPayment,
  onRequestQPay,
  onMarkQPayPaid,
  onRemovePayment,
  onResetPayments,
  onFinalize,
  onFinalizeCash,
  canFinalize,
  finalizing = false,
  chooseReceiptBuyer = false,
  finalizationBlocker,
  onBack,
  onCancelCheckout,
  pendingCardCancellation = false,
  cancelDisabled,
  disabled,
  transactionId = "",
  loyalty,
  onLoyaltyChange,
  onLookupLoyalty,
  loyaltyRedeemSession,
  loyaltyRedeemLoading = false,
  onRequestLoyaltyRedeemQr,
  onRefreshLoyaltyRedeemSession,
  onClearLoyaltyRedeemSession,
  creditBorrowers = [],
  cashTenderEnabled = true,
  repayingCredit = false,
  splitPayment = false,
  paymentFeedback = {},
  onCheckCard,
  onArchivePaidCardCheckout,
  onAbandonPendingCardCheckout,
  abandonPendingCardDisabled = false,
  onDeferPendingQrCheckout,
  deferPendingQrDisabled = false,
  qrActionDisabled,
  archivingPaidCardCheckout = false,
}: PosCheckoutProps) {
  const [enteredAmount, setEnteredAmount] = useState("");
  const [loyaltyPanelOpen, setLoyaltyPanelOpen] = useState(false);

  const [creditDialogOpen, setCreditDialogOpen] = useState(false);
  const [cancelCheckoutLoading, setCancelCheckoutLoading] = useState(false);

  const isCashTender = cashTenderEnabled && paymentMethod === "CASH";
  const cashPayment = useCashPayment(remaining > 0 ? enteredAmount : "", remaining);
  const amountPreview = checkoutPaymentAmount(repayingCredit ? "" : enteredAmount, remaining);
  const hasPendingPayment = paymentEntries.some((entry) => entry.status === "pending");
  const paymentBusy = Boolean(disabled || cashPayment.submitting || hasPendingPayment);
  const methodSelectionBusy = Boolean((methodSwitchDisabled ?? disabled) || cashPayment.submitting);
  const pendingTotal = paymentEntries
    .filter((item) => item.status === "pending")
    .reduce((sum, item) => sum + item.amount, 0);
  const confirmedEntries = paymentEntries.filter((entry) => entry.status === "confirmed");
  const confirmedTotal = confirmedEntries.reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0) / 100;
  const paidCash = isCashTender && remaining <= 0 ? summarizeCashPayments(confirmedEntries) : undefined;
  const hasConfirmedBankPayment = paymentEntries.some(
    (item) => (item.method === "QR" || item.method === "CARD") && item.status === "confirmed",
  );
  const hasPendingQPay = paymentEntries.some(
    (item) => item.method === "QR" && item.status === "pending",
  );
  const paymentAmount = isCashTender ? (cashPayment.preview?.amount ?? 0) : amountPreview.amount;
  const maxRedeemPoints = Math.max(
    0,
    Math.min(loyalty.balance, totals.grandTotal),
  );
  const effectiveRedeemPoints =
    loyalty.mode === "REDEEM"
      ? Math.max(
          0,
          Math.min(
            maxRedeemPoints,
            Math.floor(Number(loyalty.redeemPoints) || 0),
          ),
        )
      : 0;
  const estimatedEarnPoints = Math.max(
    0,
    Math.floor(
      Math.max(0, totals.grandTotal - effectiveRedeemPoints) * loyalty.earnRate,
    ),
  );
  const projectedBalance =
    loyalty.mode === "EARN"
      ? loyalty.balance + estimatedEarnPoints
      : Math.max(0, loyalty.balance - effectiveRedeemPoints) +
        estimatedEarnPoints;

  const handleNumpad = (key: string) => {
    if (key === "⌫") {
      setEnteredAmount((prev) => prev.slice(0, -1));
      return;
    }
    if (key === ".") {
      if (!enteredAmount.includes(".")) {
        setEnteredAmount((prev) => (prev === "" ? "0." : prev + "."));
      }
      return;
    }
    setEnteredAmount((prev) => {
      const next = prev + key;
      if (parseFloat(next) > 999_999_999) return prev;
      return next;
    });
  };

  const runPaymentAction = (amount: number) => {
    if (paymentBusy || amount <= 0 || (!isCashTender && amountPreview.error)) return;
    if (isCashTender) {
      const preview = cashPayment.preview;
      if (!preview || disabled) return;
      void cashPayment.submit(async () => {
        await onAddPayment("CASH", preview.amount, undefined, preview.cash);
        setEnteredAmount("");
      });
      return;
    }
    if (paymentMethod === "CREDIT") {
      setCreditDialogOpen(true);
      return;
    }

    if (paymentMethod === "QR") {
      void onRequestQPay(amount);
    } else {
      void onAddPayment(paymentMethod, amount);
    }

    setEnteredAmount("");
  };

  const handlePrimaryAction = () => {
    const amount = paymentAmount;
    if (amount <= 0) return;

    if (isCashTender) {
      runPaymentAction(amount);
      return;
    }

    runPaymentAction(amount);
  };

  const confirmCreditPayment = (credit: SaleCreditPaymentMeta) => {
    void onAddPayment("CREDIT", credit.principal, credit);
    setCreditDialogOpen(false);
    setEnteredAmount("");
  };

  const handleCancelCheckout = async () => {
    if (cancelCheckoutLoading || (cancelDisabled ?? disabled)) return;
    setCancelCheckoutLoading(true);
    try {
      await onCancelCheckout();
    } finally {
      setCancelCheckoutLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Төлбөр тооцоо болон M Point"
      onKeyDown={(event) => {
        const method = paymentMethodForKey(event.key);
        if (
          method && !splitPayment &&
          !methodSelectionBusy
        ) {
          event.preventDefault();
          onChangeMethod(method);
          setEnteredAmount("");
        }
      }}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden overscroll-contain bg-slate-50"
    >
      {/* Header */}
      <header className="flex items-center justify-between border-b border-slate-300 px-6 py-3 shrink-0 max-[1500px]:px-4 max-[1500px]:py-2.5 [@media(max-height:850px)]:py-2">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded bg-blue-600 max-[760px]:h-5 max-[760px]:w-5">
              <span className="text-[10px] font-black text-white">M</span>
            </div>
            <span className="text-sm font-bold text-slate-950 max-[760px]:text-xs">
              MGL POS
            </span>
          </div>
          <span className="text-slate-400">•</span>
          <span className="text-xs text-slate-600 max-[760px]:text-[10px]">
            {splitPayment ? "Хэсэгчилсэн төлбөр" : "Төлбөр тооцоо"} {transactionId}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            disabled={finalizing}
            className="disabled:opacity-40 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-500 max-[760px]:px-2.5 max-[760px]:py-1 max-[760px]:text-[10px]"
          >
            Сагс руу буцах
          </button>
          <button
            type="button"
            onClick={() => void handleCancelCheckout()}
            disabled={(cancelDisabled ?? disabled) || cancelCheckoutLoading}
            title={pendingCardCancellation ? "Картын төлбөр цуцлах" : "Гүйлгээ цуцалж, сагс цэвэрлэх"}
            aria-label={pendingCardCancellation ? "Картын төлбөр цуцлах" : "Гүйлгээ цуцалж, сагс цэвэрлэх"}
            className="rounded-md border border-rose-300 bg-white p-1.5 text-rose-600 transition-colors hover:border-rose-600 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-40 max-[760px]:p-1"
          >
            {cancelCheckoutLoading ? (
              <RefreshCw size={14} className="animate-spin" />
            ) : (
              <X size={14} />
            )}
          </button>
        </div>
      </header>

      {methodSwitchMessage && (
        <div role={methodSwitchError ? "alert" : "status"} aria-live="polite" className={`shrink-0 border-b px-4 py-3 text-sm font-semibold leading-5 ${methodSwitchError ? "border-rose-200 bg-rose-50 text-rose-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
          {methodSwitchMessage}
        </div>
      )}

      {/* Body */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* ── Left: payment selector + numpad ── */}
        <div className="flex min-h-0 w-[360px] shrink-0 flex-col gap-2 overflow-y-auto overscroll-contain border-r border-slate-300 p-3 min-[1600px]:w-[400px] min-[1600px]:p-4">
          {cardPaymentMode && (splitPayment || paymentMethod === "CARD") && (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-700">
              {cardPaymentMode === "MANUAL"
                ? "Карт · гараар: терминал дээр төлбөр амжилттай болсны дараа картын төлбөрийг бүртгэнэ."
                : "Карт · API: терминалын баталгаажуулалтыг хүлээнэ. Холболтын алдаа гарвал гар горимд шилжихгүй."}
            </p>
          )}
          {splitPayment ? (
            <SplitPaymentPlanner remaining={remaining} entries={paymentEntries} disabled={Boolean(disabled)} feedback={paymentFeedback} onCheckCard={onCheckCard} onCheckQr={onMarkQPayPaid} onPay={async (method, amount, cash) => {
              onChangeMethod(method);
              if (method === "QR") await onRequestQPay(amount);
              else await onAddPayment(method, amount, undefined, cash);
            }} />
          ) : <>
          {/* Payment method tabs */}
          <div className="shrink-0">
            <p className="sr-only">Төлбөрийн хэлбэр</p>
            <div className="grid grid-cols-4 gap-2">
              {PAYMENT_OPTIONS.map((opt) => {
                const isActive = paymentMethod === opt.value;
                const Icon =
                  opt.value === "CASH"
                    ? Banknote
                    : opt.value === "CARD"
                      ? CreditCard
                      : opt.value === "CREDIT"
                        ? HandCoins
                        : QrCode;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={methodSelectionBusy || (opt.value === "CREDIT" && (repayingCredit || paymentEntries.some(entry => entry.credit?.voucherCode)))}
                    aria-keyshortcuts={PAYMENT_SHORTCUTS[opt.value]}
                    aria-pressed={isActive}
                    onClick={() => {
                      setEnteredAmount("");
                      onChangeMethod(opt.value);
                    }}
                    className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-1 text-xs font-bold transition-colors ${
                      isActive
                        ? "border-blue-500 bg-blue-50 text-blue-800 shadow-sm"
                        : "bg-white text-slate-600 border-slate-300 hover:border-blue-400 hover:text-slate-700"
                    }`}
                  >
                    <Icon size={16} />
                    {opt.label}
                    <kbd className="text-[10px] font-semibold text-slate-600">
                      {PAYMENT_SHORTCUTS[opt.value]}
                    </kbd>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Amount entry display */}
          {isCashTender ? (
            (remaining > 0 || paidCash) && (
              <CashPaymentPanel
                remaining={remaining}
                enteredAmount={paidCash ? String(paidCash.receivedAmount) : enteredAmount}
                cash={paidCash ?? cashPayment.preview?.cash}
                error={remaining > 0 ? cashPayment.error : undefined}
                disabled={paymentBusy || remaining <= 0}
                showExactButton={remaining > 0}
                onChange={setEnteredAmount}
              />
            )
          ) : (
            <CheckoutPaymentAmount value={repayingCredit ? "" : enteredAmount} remaining={remaining} preview={amountPreview} disabled={paymentBusy || repayingCredit} onChange={setEnteredAmount} />
          )}

          {!repayingCredit && (
            <button
              type="button"
              onClick={() => {
                setLoyaltyPanelOpen(true);
              }}
              disabled={paymentBusy || paymentEntries.some((entry) => entry.status === "confirmed")}
              className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-700 hover:bg-slate-100"
            >
              M Point ашиглах (заавал биш)
            </button>
          )}
          <div className="grid shrink-0 grid-cols-2 gap-2">
            {(!isCashTender ||
              (cashPayment.preview &&
                cashPayment.preview.amount < remaining)) && (
              <button
                type="button"
                onClick={handlePrimaryAction}
                disabled={
                  disabled ||
                  cashPayment.submitting ||
                  remaining <= 0 || hasPendingPayment || (!isCashTender && Boolean(amountPreview.error)) ||
                  (isCashTender && !cashPayment.preview)
                }
                className="rounded-xl bg-blue-600 px-3 py-3 text-xs font-black text-white hover:bg-blue-500 disabled:opacity-40 max-[1500px]:py-2.5 max-[1180px]:text-[11px] [@media(max-height:850px)]:py-2"
              >
                {cashPayment.submitting
                  ? "Бүртгэж байна…"
                  : isCashTender
                    ? "Хэсэгчилсэн төлбөр нэмэх"
                    : paymentMethod === "QR"
                      ? `QR ₮${paymentAmount.toLocaleString()}`
                      : `${PAYMENT_OPTIONS.find((item) => item.value === paymentMethod)?.label || "Төлбөр"} ₮${paymentAmount.toLocaleString()}`}
              </button>
            )}
            {paymentEntries.length > 0 && (
              <button
                type="button"
                onClick={() => void onResetPayments()}
                disabled={
                  paymentBusy || paymentEntries.length === 0 || hasConfirmedBankPayment
                }
                className="rounded-xl border border-slate-300 px-3 py-3 text-xs font-bold text-slate-700 hover:border-blue-500 disabled:opacity-40 max-[1500px]:py-2.5 max-[1180px]:text-[11px] [@media(max-height:850px)]:py-2"
              >
                Төлбөрүүд цэвэрлэх
              </button>
            )}
          </div>

          {!repayingCredit && remaining > 0 && <PaymentKeypad
            tone="light"
            disabled={paymentBusy}
            onKey={handleNumpad}
            onAmount={setEnteredAmount}
          />}
          {pendingTotal > 0 && (
            <p
              role="status"
              className="shrink-0 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800"
            >
              Хүлээгдэж буй төлбөр: ₮{pendingTotal.toLocaleString()}
            </p>
          )}
          </>}

        </div>

        {/* ── Right: order summary ── */}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-6 max-[1500px]:gap-3 max-[1500px]:p-4 max-[1180px]:gap-2.5 max-[1180px]:p-3 [@media(max-height:850px)]:gap-2.5 [@media(max-height:850px)]:p-3">
          <p className="text-[10px] font-bold uppercase tracking-widest text-slate-600 shrink-0">
            Захиалгын жагсаалт
          </p>

          {/* Scrollable item list */}
          <div className="min-h-20 flex-1 overflow-y-auto overscroll-contain space-y-2 pr-1">
            {lines.map((line) => (
              <div
                key={line.productId}
                className="flex items-center justify-between rounded-xl border border-slate-300 bg-white px-4 py-3 max-[1280px]:px-3 max-[1280px]:py-2.5"
              >
                <div className="flex-1 min-w-0 mr-4">
                  <p className="text-sm font-semibold text-slate-950 truncate">
                    {line.name}
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {formatPosQuantity(line.qty, line.measureUnit)} × ₮
                    {line.unitPrice.toLocaleString()}
                  </p>
                </div>
                <p className="text-sm font-bold text-slate-800 tabular-nums shrink-0">
                  ₮{(line.qty * line.unitPrice).toLocaleString()}
                </p>
              </div>
            ))}
          </div>

          {(qpayModal?.open || hasPendingQPay) && (
            <CheckoutQPayPanel
              invoice={qpayModal}
              pendingId={
                paymentEntries.find(
                  (entry) =>
                    entry.method === "QR" && entry.status === "pending",
                )?.invoiceId
              }
              busy={onDeferPendingQrCheckout ? Boolean(deferPendingQrDisabled || archivingPaidCardCheckout) : qrActionDisabled ?? Boolean(disabled)}
              abandonOrder={Boolean(onDeferPendingQrCheckout)}
              errorMessage={statusTone === "not-found" ? statusMessage : undefined}
              onCheck={onMarkQPayPaid}
              onCancel={() => {
                if (onDeferPendingQrCheckout) return onDeferPendingQrCheckout();
                const pending = paymentEntries.find(
                  (entry) =>
                    entry.method === "QR" && entry.status === "pending",
                );
                if (pending) return onRemovePayment(pending.id);
              }}
            />
          )}

          {paymentMethod === "CARD" ? cardTerminalRelease : null}
          {!qpayModal?.open && <CheckoutPaymentError
            method={paymentMethod}
            message={statusMessage}
            tone={statusTone}
            feedback={paymentFeedback}
            confirmedPaid={confirmedTotal}
            pendingCardCancellation={pendingCardCancellation}
            unknownCardPayment={paymentEntries.some(entry => entry.method === "CARD" && entry.status === "pending")}
            hasPendingQPay={hasPendingQPay}
            cancelling={cancelCheckoutLoading}
            disabled={cancelDisabled ?? disabled}
            onCancel={() => void handleCancelCheckout()}
          />}

          {confirmedTotal > 0 && !finalizing && statusTone !== "not-found" && (
            <CheckoutPaymentNotice
              paid={confirmedTotal}
              remaining={remaining}
              blocker={finalizationBlocker}
              chooseReceiptBuyer={chooseReceiptBuyer}
            />
          )}

          <CheckoutPaymentLedger entries={paymentEntries} remaining={remaining} disabled={disabled} onCheckQr={onMarkQPayPaid} onCheckCard={onCheckCard} feedback={paymentFeedback} onRemove={onRemovePayment}
            onAbandonQrOrder={onDeferPendingQrCheckout} abandonQrDisabled={deferPendingQrDisabled || archivingPaidCardCheckout} />

          {/* Totals card */}
          <div className="shrink-0 space-y-2.5 rounded-2xl border border-slate-300 bg-white px-6 py-5 max-[1500px]:space-y-2 max-[1500px]:px-4 max-[1500px]:py-4 [@media(max-height:850px)]:py-3">
            <div className="flex justify-between text-sm text-slate-600">
              <span>Дүн</span>
              <span className="tabular-nums">
                ₮{totals.subTotal.toLocaleString()}
              </span>
            </div>
            {totals.taxTotal > 0 && (
              <div className="flex justify-between text-sm text-slate-600">
                <span>НӨАТ</span>
                <span className="tabular-nums">
                  ₮{totals.taxTotal.toLocaleString()}
                </span>
              </div>
            )}
            {totals.discountTotal > 0 && (
              <div className="flex justify-between text-sm text-emerald-700">
                <span>Хөнгөлөлт</span>
                <span className="tabular-nums">
                  -₮{totals.discountTotal.toLocaleString()}
                </span>
              </div>
            )}
            <div className="pt-4 border-t border-slate-300">
              <p className="text-[10px] uppercase tracking-widest text-slate-600">
                Нийт төлөх дүн
              </p>
              <p className="mt-1 text-5xl font-black leading-none tabular-nums text-blue-600 max-[1500px]:text-4xl [@media(max-height:850px)]:text-3xl">
                ₮{totals.grandTotal.toLocaleString()}
              </p>
              <p className="mt-2 text-xs font-semibold text-slate-600 max-[1280px]:text-[11px]">
                Төлбөр баталгаажсан: ₮
                {confirmedTotal.toLocaleString()}{" "}
                • Үлдэгдэл: ₮{remaining.toLocaleString()}
              </p>
            </div>
          </div>

          {/* Action buttons */}
          <div className="space-y-2 shrink-0">
            {onAbandonPendingCardCheckout && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="mb-2 text-xs text-amber-900">Терминалын хариу ирээгүй. Энэ захиалгыг хадгалаад дараагийн үйлчлүүлэгч авна. Өмнөх төлбөрийг дахин уншуулахгүй, дараа нь тулгаж шалгана.</p>
              <button type="button" onClick={() => void onAbandonPendingCardCheckout()} disabled={abandonPendingCardDisabled || archivingPaidCardCheckout}
                className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50">
                {archivingPaidCardCheckout ? "Захиалгыг хадгалж байна…" : "Захиалгыг орхиод шинээр эхлүүлэх"}
              </button>
            </div>}
            {onArchivePaidCardCheckout && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="mb-2 text-xs text-amber-900">Энэ сагсны төлбөр авсан. Борлуулалтыг дараа нь тулгаж шалгахаар хадгалж, шинэ үйлчлүүлэгч авна.</p>
              <button type="button" onClick={onArchivePaidCardCheckout} disabled={disabled || archivingPaidCardCheckout}
                className="min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50">
                {archivingPaidCardCheckout ? "Сагсыг хадгалж байна…" : "Тусад нь хадгалаад шинэ борлуулалт эхлүүлэх"}
              </button>
            </div>}
            <button
              type="button"
              onClick={() => {
                if (canFinalize) {
                  onFinalize();
                  return;
                }
                const preview = cashPayment.preview;
                if (splitPayment || !isCashTender || !preview || preview.amount < remaining)
                  return;
                void cashPayment.submit(async () => {
                  await onFinalizeCash(preview.amount, preview.cash);
                  setEnteredAmount("");
                });
              }}
              aria-busy={finalizing}
              disabled={
                finalizing ||
                disabled ||
                cashPayment.submitting ||
                (!canFinalize &&
                  !(
                    !splitPayment && isCashTender &&
                    cashPayment.preview &&
                    cashPayment.preview.amount >= remaining &&
                    remaining > 0 &&
                    !paymentEntries.some((entry) => entry.status === "pending")
                  ))
              }
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-4 text-base font-black text-white shadow-lg shadow-blue-200/30 transition-colors hover:bg-blue-500 active:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40 max-[1500px]:py-3 max-[1500px]:text-sm [@media(max-height:850px)]:py-2.5"
            >
              {finalizing ? "Борлуулалт бүртгэж байна…" : "Гүйлгээ батлах"}
              {finalizing ? (
                <RefreshCw size={18} aria-hidden="true" className="motion-safe:animate-spin" />
              ) : (
                <ChevronRight size={18} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={onBack}
              disabled={finalizing || hasConfirmedBankPayment}
              className="w-full rounded-xl border border-slate-300 px-6 py-3 text-sm font-semibold text-slate-600 transition-colors hover:border-blue-500 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-40 max-[1500px]:py-2.5 max-[1500px]:text-xs [@media(max-height:850px)]:py-2"
            >
              ← Кассанд буцах
            </button>
          </div>
        </div>
      </div>

      {loyaltyPanelOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <button
            type="button"
            aria-label="M Point popup хаах"
            onClick={() => setLoyaltyPanelOpen(false)}
            className="absolute inset-0 cursor-default"
          />
          <div className="relative max-h-[calc(100dvh-2rem)] w-full max-w-5xl overflow-y-auto rounded-3xl border border-slate-300 bg-slate-50 p-5 shadow-2xl shadow-black/60 max-[760px]:max-h-[calc(100dvh-1rem)] max-[760px]:rounded-2xl max-[760px]:p-3">
            <button
              type="button"
              onClick={() => setLoyaltyPanelOpen(false)}
              className="absolute right-4 top-4 z-10 rounded-full border border-slate-300 bg-white p-2 text-slate-600 transition hover:border-blue-500 hover:text-slate-950 max-[760px]:right-3 max-[760px]:top-3"
              aria-label="M Point popup хаах"
            >
              <X size={18} />
            </button>
            <CheckoutLoyaltyPanel
              loyalty={loyalty}
              onLoyaltyChange={onLoyaltyChange}
              onLookupLoyalty={onLookupLoyalty}
              onContinue={() => setLoyaltyPanelOpen(false)}
              loyaltyRedeemSession={loyaltyRedeemSession}
              loyaltyRedeemLoading={loyaltyRedeemLoading}
              onRequestLoyaltyRedeemQr={onRequestLoyaltyRedeemQr}
              onRefreshLoyaltyRedeemSession={onRefreshLoyaltyRedeemSession}
              onClearLoyaltyRedeemSession={onClearLoyaltyRedeemSession}
              statusMessage={statusMessage}
              statusTone={statusTone}
              disabled={disabled}
              estimatedEarnPoints={estimatedEarnPoints}
              maxRedeemPoints={maxRedeemPoints}
              effectiveRedeemPoints={effectiveRedeemPoints}
              projectedBalance={projectedBalance}
            />
          </div>
        </div>
      )}

      {creditDialogOpen && (
        <CreditPaymentDialog
          organizationId={organizationId}
          amount={paymentAmount}
          borrowers={creditBorrowers}
          onClose={() => setCreditDialogOpen(false)}
          onConfirm={confirmCreditPayment}
        />
      )}
    </div>
  );
}
