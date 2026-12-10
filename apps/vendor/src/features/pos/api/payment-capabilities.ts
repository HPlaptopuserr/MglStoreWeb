import { posRequest, PosApiError } from "./_pos-client";

export const PAYMENT_OFFLINE_MESSAGE =
  "Интернет холболтгүй байна. Холболтоо сэргээгээд дахин оролдоно уу. Төлбөр эхлээгүй.";

/** Browser offline is positive evidence only before a financial request is sent. */
export function assertBrowserPaymentOnline(code = "PAYMENT_NOT_STARTED"): void {
  if (typeof navigator !== "undefined" && navigator.onLine === false)
    throw new PosApiError(PAYMENT_OFFLINE_MESSAGE, 409, code);
}

/** Do not send a financial request to an API that cannot preserve its request ID. */
export async function requirePaymentRecoverySupport(
  requireQrCheckout = false,
  signal?: AbortSignal,
): Promise<void> {
  assertBrowserPaymentOnline();
  if (signal?.aborted)
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  let result: { paymentRecoveryVersion?: number; qrCheckoutVersion?: number };
  try {
    const timeout = AbortSignal.timeout(10_000);
    result = await posRequest("/pos/payments/capabilities", {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error: unknown) {
    if (signal?.aborted) throw signal.reason ?? error;
    assertBrowserPaymentOnline();
    throw new PosApiError(
      "Төлбөрийн API-тай холбогдож чадсангүй. Серверийн холболтоо шалгаад дахин оролдоно уу. Төлбөр эхлээгүй.",
      409,
      "PAYMENT_NOT_STARTED",
    );
  }
  assertBrowserPaymentOnline();
  if (
    result.paymentRecoveryVersion === 1 &&
    (!requireQrCheckout || result.qrCheckoutVersion === 1)
  )
    return;
  throw new PosApiError(
    "Төлбөрийн API шинэчлэгдээгүй байна. Кассын хуудсаа шинэчилж дахин шалгана уу. Төлбөр эхлээгүй.",
    409,
    "PAYMENT_NOT_STARTED",
  );
}
