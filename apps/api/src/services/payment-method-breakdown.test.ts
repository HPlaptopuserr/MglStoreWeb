import assert from "node:assert/strict";
import test from "node:test";
import { createPaymentMethodBreakdown } from "./payment-method-breakdown";

test("grouped totals map QR and QPAY to qr and the rest to other", () => {
  const breakdown = createPaymentMethodBreakdown();
  breakdown.addGroup("CASH", 1_000, 2);
  breakdown.addGroup("CARD", 2_000, 3);
  breakdown.addGroup("QPAY", 3_000, 4);
  breakdown.addGroup("QR", 500, 1);
  breakdown.addGroup("CREDIT", 700, 1);
  breakdown.addGroup("BANK_TRANSFER", 300, 1);
  breakdown.addGroup(null, 50, 1);

  assert.deepEqual(breakdown.result(), {
    cash: { amount: 1_000, transactions: 2 },
    card: { amount: 2_000, transactions: 3 },
    qr: { amount: 3_500, transactions: 5 },
    other: { amount: 1_050, transactions: 3 },
  });
});

test("a mixed sale is split by its stored payment lines", () => {
  const breakdown = createPaymentMethodBreakdown();
  breakdown.addSale({
    grandTotal: 100,
    paymentMethod: "MIXED",
    paymentBreakdown: [
      { method: "CASH", amount: 20 },
      { method: "CARD", amount: 15 },
      { method: "CARD", amount: 15 },
      { method: "QPAY", amount: 30 },
      { method: "CREDIT", amount: 10 },
    ],
    redeemedPoints: 10,
  });

  assert.deepEqual(breakdown.result(), {
    cash: { amount: 20, transactions: 1 },
    card: { amount: 30, transactions: 1 },
    qr: { amount: 30, transactions: 1 },
    other: { amount: 20, transactions: 1 },
  });
});

test("a legacy mixed sale falls back to linked card and QR payments", () => {
  const breakdown = createPaymentMethodBreakdown();
  breakdown.addSale({
    grandTotal: 100,
    paymentMethod: "MIXED",
    cardPayments: [40],
    qpayPayments: [25],
  });

  const result = breakdown.result();
  assert.equal(result.card.amount, 40);
  assert.equal(result.qr.amount, 25);
  assert.equal(result.cash.amount, 35);
  assert.deepEqual(result.other, { amount: 0, transactions: 0 });
});

test("redeemed points move out of the paid method without changing the total", () => {
  const breakdown = createPaymentMethodBreakdown();
  breakdown.addGroup("CASH", 1_000, 1);
  breakdown.moveToOther("CASH", 150);

  const result = breakdown.result();
  assert.equal(result.cash.amount, 850);
  assert.equal(result.other.amount, 150);
});
