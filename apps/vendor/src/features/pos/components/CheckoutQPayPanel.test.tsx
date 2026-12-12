import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CheckoutQPayPanel } from "./CheckoutQPayPanel";

const invoice = { open: true, invoiceId: "invoice", amount: 1500, qrText: "test-qr", qrImage: "", expiresAt: "2026-12-12T04:00:00Z" };
test("provider cancellation errors remain visible while the QR panel is open", () => {
  const html = renderToStaticMarkup(<CheckoutQPayPanel invoice={invoice} pendingId="invoice" busy={false}
    errorMessage="Minu цуцлалтыг баталгаажуулсангүй. Хүсэлт хэвээр хадгалагдсан." onCancel={async () => {}} onCheck={() => {}} />);
  assert.match(html, /role="alert"/);
  assert.match(html, /Minu цуцлалтыг баталгаажуулсангүй/);
  assert.match(html, /Төлбөр цуцлах/);
  assert.doesNotMatch(html, /disabled=""/);
});
test("request processing disables QR actions and a fresh request has no stale error", () => {
  const html = renderToStaticMarkup(<CheckoutQPayPanel invoice={invoice} pendingId="invoice" busy onCancel={() => {}} onCheck={() => {}} />);
  assert.match(html, /disabled=""/);
  assert.doesNotMatch(html, /role="alert"/);
});
