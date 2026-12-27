import {
  resolveSalePayments,
  roundShiftMoney,
  type ShiftSaleAccountingInput,
} from "../routes/operations/pos/shift-accounting";

export type PaymentMethodBucket = "cash" | "card" | "qr" | "other";

export type PaymentMethodBreakdown = Record<
  PaymentMethodBucket,
  { amount: number; transactions: number }
>;

type MethodAmount = { method: string | null; amount: number };

const MONEY_EPSILON = 0.01;

const bucketFor = (method: string | null): PaymentMethodBucket => {
  switch (method?.trim().toUpperCase()) {
    case "CASH":
      return "cash";
    case "CARD":
      return "card";
    case "QR":
    case "QPAY":
      return "qr";
    default:
      return "other";
  }
};

/**
 * Splits confirmed totals by payment method. Whatever is not cash, card or QR
 * (credit, bank transfer, loyalty points, unknown) lands in `other`, so the
 * buckets always add up to the total that was passed in.
 */
export function createPaymentMethodBreakdown() {
  const breakdown: PaymentMethodBreakdown = {
    cash: { amount: 0, transactions: 0 },
    card: { amount: 0, transactions: 0 },
    qr: { amount: 0, transactions: 0 },
    other: { amount: 0, transactions: 0 },
  };

  /** One transaction that may be split over several payment methods. */
  const addSplit = (total: number, payments: MethodAmount[]) => {
    const used = new Set<PaymentMethodBucket>();
    let remainder = total;
    for (const payment of payments) {
      const bucket = bucketFor(payment.method);
      if (bucket === "other") continue;
      breakdown[bucket].amount += payment.amount;
      remainder -= payment.amount;
      used.add(bucket);
    }
    breakdown.other.amount += remainder;
    if (Math.abs(remainder) > MONEY_EPSILON) used.add("other");
    for (const bucket of used) breakdown[bucket].transactions += 1;
  };

  return {
    /** Many transactions already aggregated under a single method. */
    addGroup(method: string | null, amount: number, transactions: number) {
      const bucket = breakdown[bucketFor(method)];
      bucket.amount += amount;
      bucket.transactions += transactions;
    },
    /** Points paid part of a sale already counted through `addGroup`. */
    moveToOther(method: string | null, amount: number) {
      const bucket = bucketFor(method);
      if (bucket === "other" || amount <= 0) return;
      breakdown[bucket].amount -= amount;
      breakdown.other.amount += amount;
      breakdown.other.transactions += 1;
    },
    addSplit,
    addSale(sale: ShiftSaleAccountingInput) {
      addSplit(Number(sale.grandTotal), resolveSalePayments(sale));
    },
    result(): PaymentMethodBreakdown {
      const rounded = (bucket: PaymentMethodBucket) => ({
        amount: roundShiftMoney(breakdown[bucket].amount),
        transactions: breakdown[bucket].transactions,
      });
      return {
        cash: rounded("cash"),
        card: rounded("card"),
        qr: rounded("qr"),
        other: rounded("other"),
      };
    },
  };
}
