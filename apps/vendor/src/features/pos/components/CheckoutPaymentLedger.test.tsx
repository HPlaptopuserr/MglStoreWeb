import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CheckoutPaymentLedger } from "./CheckoutPaymentLedger";
import type { CheckoutPaymentEntry } from "./PosCheckoutView";

const entry: CheckoutPaymentEntry = { id: "qr", invoiceId: "invoice", method: "QR", status: "pending", amount: 12100 };
const props = { entries: [entry], remaining: 12100, onCheckQr: () => {}, onRemove: async () => {} };
test("pending QR ledger offers order abandonment despite the ordinary checkout lock", () => {
  const html = renderToStaticMarkup(<CheckoutPaymentLedger {...props} disabled onAbandonQrOrder={async () => {}} />);
  const action = html.match(/<button[^>]*aria-label="Захиалгыг орхиод шинээр эхлүүлэх"[^>]*>/)?.[0];
  assert.ok(action);
  assert.doesNotMatch(action, /disabled=""/);
  assert.doesNotMatch(html, />QR цуцлах</);
});
test("archiving disables duplicate order abandonment", () => {
  const html = renderToStaticMarkup(<CheckoutPaymentLedger {...props} onAbandonQrOrder={async () => {}} abandonQrDisabled />);
  const action = html.match(/<button[^>]*aria-label="Захиалгыг орхиод шинээр эхлүүлэх"[^>]*>/)?.[0];
  assert.ok(action);
  assert.match(action, /disabled=""/);
});
test("confirmed QR cannot be abandoned and mixed-payment cancellation keeps its existing action", () => {
  const confirmed = renderToStaticMarkup(<CheckoutPaymentLedger {...props} entries={[{ ...entry, status: "confirmed" }]} onAbandonQrOrder={async () => {}} />);
  assert.doesNotMatch(confirmed, /Захиалгыг орхиод шинээр эхлүүлэх/);
  const standard = renderToStaticMarkup(<CheckoutPaymentLedger {...props} />);
  assert.match(standard, /QR цуцлах/);
});
