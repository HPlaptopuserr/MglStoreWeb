import assert from "node:assert/strict";
import test from "node:test";
import { cancelQPayInvoice, clearTokenCache } from "./qpay";
import { cancelSystemQrInvoice } from "./systemqr";
import { SystemQrCancellationError } from "./systemqr-cancellation";

test("Minu 001/0100 failures stay unconfirmed and repeated clicks do not resend cancellation", async t => {
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = async input => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith("/login")) return Response.json({ status: "000", entity: "cancel-test-token" });
    return Response.json({ status: url.includes("/subMerchant/") ? "001" : "0100", message: "Системийн алдаа" });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const invoice = { merchantCode: "cancel-failure-merchant", invoiceNumber: "cancel-failure-invoice" };
  const cancel = () => cancelSystemQrInvoice(invoice, "cancel-failure-user", "test-password");
  await assert.rejects(cancel(), (error: unknown) => {
    assert.ok(error instanceof SystemQrCancellationError);
    assert.equal(error.dynamic.status, "001");
    assert.equal(error.legacy.status, "0100");
    return true;
  });
  await assert.rejects(cancel(), SystemQrCancellationError);
  assert.equal(requests.filter(url => url.endsWith("/cancelQr")).length, 2);
  // Credential recovery must not inherit a failure cached with the old password.
  await assert.rejects(cancelSystemQrInvoice(invoice, "cancel-failure-user", "corrected-password"));
  assert.equal(requests.filter(url => url.endsWith("/cancelQr")).length, 4);
});

test("cancelQPayInvoice deletes the exact provider invoice", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalBaseUrl = process.env.QPAY_BASE_URL;
  const originalClientId = process.env.QPAY_CLIENT_ID;
  const originalClientSecret = process.env.QPAY_CLIENT_SECRET;
  const requests: Array<{ url: string; method: string }> = [];

  process.env.QPAY_BASE_URL = "https://qpay.example/v2";
  process.env.QPAY_CLIENT_ID = "test-client";
  process.env.QPAY_CLIENT_SECRET = "test-secret";
  clearTokenCache();
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, method: String(init?.method || "GET") });
    if (url.endsWith("/auth/token")) {
      return Response.json({
        access_token: "test-token",
        token_type: "bearer",
        expires_in: 3600,
        refresh_token: "refresh-token",
      });
    }
    return Response.json({ ok: true });
  };

  t.after(() => {
    globalThis.fetch = originalFetch;
    clearTokenCache();
    if (originalBaseUrl === undefined) delete process.env.QPAY_BASE_URL;
    else process.env.QPAY_BASE_URL = originalBaseUrl;
    if (originalClientId === undefined) delete process.env.QPAY_CLIENT_ID;
    else process.env.QPAY_CLIENT_ID = originalClientId;
    if (originalClientSecret === undefined) delete process.env.QPAY_CLIENT_SECRET;
    else process.env.QPAY_CLIENT_SECRET = originalClientSecret;
  });

  await cancelQPayInvoice("INV/123");

  assert.deepEqual(requests, [
    { url: "https://qpay.example/v2/auth/token", method: "POST" },
    { url: "https://qpay.example/v2/invoice/INV%2F123", method: "DELETE" },
  ]);
});

test("cancelSystemQrInvoice cancels the exact Minu invoice", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalBaseUrl = process.env.SYSTEMQR_BASE_URL;
  const originalDeeplinkUrl = process.env.SYSTEMQR_DEEPLINK_URL;
  const requests: Array<{ url: string; body: unknown }> = [];

  process.env.SYSTEMQR_BASE_URL = "https://systemqr.example/qrpay";
  process.env.SYSTEMQR_DEEPLINK_URL = "https://systemqr.example/deeplink";
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({
      url,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (url.endsWith("/login")) {
      return Response.json({ status: "000", entity: "test-token" });
    }
    return Response.json({ status: "000", message: "success" });
  };

  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalBaseUrl === undefined) delete process.env.SYSTEMQR_BASE_URL;
    else process.env.SYSTEMQR_BASE_URL = originalBaseUrl;
    if (originalDeeplinkUrl === undefined) delete process.env.SYSTEMQR_DEEPLINK_URL;
    else process.env.SYSTEMQR_DEEPLINK_URL = originalDeeplinkUrl;
  });

  await cancelSystemQrInvoice(
    { merchantCode: "MERCHANT-123", invoiceNumber: "MINU-123" },
    "merchant-user",
    "merchant-password",
  );

  assert.deepEqual(requests, [
    {
      url: "https://systemqr.example/qrpay/login",
      body: { username: "merchant-user", password: "merchant-password" },
    },
    {
      url: "https://systemqr.example/deeplink/subMerchant/cancelQr",
      body: { merchantCode: "MERCHANT-123", invoiceNumber: "MINU-123" },
    },
  ]);
});

test("cancelSystemQrInvoice falls back to the legacy Minu cancel endpoint", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalBaseUrl = process.env.SYSTEMQR_BASE_URL;
  const originalDeeplinkUrl = process.env.SYSTEMQR_DEEPLINK_URL;
  const requests: Array<{ url: string; body: unknown }> = [];

  process.env.SYSTEMQR_BASE_URL = "https://systemqr.example/qrpay";
  process.env.SYSTEMQR_DEEPLINK_URL = "https://systemqr.example/deeplink";
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({
      url,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (url.endsWith("/login")) {
      return Response.json({ status: "000", entity: "test-token" });
    }
    if (url.includes("/subMerchant/cancelQr")) {
      return Response.json({ status: "001", message: "Системийн алдаа" });
    }
    return Response.json({ status: "000", message: "success" });
  };

  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalBaseUrl === undefined) delete process.env.SYSTEMQR_BASE_URL;
    else process.env.SYSTEMQR_BASE_URL = originalBaseUrl;
    if (originalDeeplinkUrl === undefined) delete process.env.SYSTEMQR_DEEPLINK_URL;
    else process.env.SYSTEMQR_DEEPLINK_URL = originalDeeplinkUrl;
  });

  await cancelSystemQrInvoice(
    { merchantCode: "MERCHANT-123", invoiceNumber: "MINU-123" },
    "merchant-user-fallback",
    "merchant-password-fallback",
  );

  assert.deepEqual(requests, [
    {
      url: "https://systemqr.example/qrpay/login",
      body: {
        username: "merchant-user-fallback",
        password: "merchant-password-fallback",
      },
    },
    {
      url: "https://systemqr.example/deeplink/subMerchant/cancelQr",
      body: { merchantCode: "MERCHANT-123", invoiceNumber: "MINU-123" },
    },
    {
      url: "https://systemqr.example/qrpay/cancelQr",
      body: { invoiceNumber: "MINU-123" },
    },
  ]);
});
