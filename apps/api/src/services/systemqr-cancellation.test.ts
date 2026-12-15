import assert from "node:assert/strict";
import test from "node:test";
import {
  runSystemQrCancellation,
  SystemQrCancellationError,
} from "./systemqr-cancellation";

test("concurrent browser and background cancellation share one provider operation", async () => {
  let release: (() => void) | undefined;
  let calls = 0;
  const response = new Promise<void>((resolve) => {
    release = resolve;
  });
  const cancel = async () => {
    calls += 1;
    await response;
  };
  const browser = runSystemQrCancellation("concurrent-invoice", cancel);
  const background = runSystemQrCancellation("concurrent-invoice", cancel);
  assert.equal(browser, background);
  await Promise.resolve();
  assert.equal(calls, 1);
  release?.();
  await Promise.all([browser, background]);
});

test("provider failure remains unconfirmed, throttles retries, and retries after cooldown", async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  const cancel = async () => {
    calls += 1;
    throw new SystemQrCancellationError({ status: "001" }, { status: "0100" });
  };
  await assert.rejects(
    runSystemQrCancellation("failed-invoice", cancel),
    SystemQrCancellationError,
  );
  now += 20_000;
  await assert.rejects(
    runSystemQrCancellation("failed-invoice", cancel),
    (error: unknown) => {
      assert.ok(error instanceof SystemQrCancellationError);
      assert.equal(error.retryAfterSeconds, 40);
      assert.match(error.publicMessage, /баталгаажуулсангүй.*001\/0100/);
      return true;
    },
  );
  assert.equal(calls, 1);
  now += 40_000;
  await assert.rejects(
    runSystemQrCancellation("failed-invoice", cancel),
    SystemQrCancellationError,
  );
  assert.equal(calls, 2);
});

test("failure on one invoice does not suppress another invoice", async () => {
  await assert.rejects(
    runSystemQrCancellation("isolated-failure", async () => {
      throw new SystemQrCancellationError(
        { status: "001" },
        { status: "0100" },
      );
    }),
  );
  let cancelled = false;
  await runSystemQrCancellation("other-invoice", async () => {
    cancelled = true;
  });
  assert.equal(cancelled, true);
});

test("authentication failures allow the caller to retry with corrected credentials", async () => {
  await assert.rejects(
    runSystemQrCancellation("auth-failure", async () => {
      throw new Error("SystemQR Login Error");
    }),
  );
  let retried = false;
  await runSystemQrCancellation("auth-failure", async () => {
    retried = true;
  });
  assert.equal(retried, true);
});

test("network timeout is unconfirmed and cannot fan out repeated cancellations", async (t) => {
  let now = 2_000_000;
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  const cancel = async () => {
    calls += 1;
    throw new DOMException("Timed out", "TimeoutError");
  };
  await assert.rejects(
    runSystemQrCancellation("timeout-invoice", cancel),
    (error: unknown) => {
      assert.ok(error instanceof SystemQrCancellationError);
      assert.equal(error.code, "QR_PROVIDER_CANCELLATION_UNCONFIRMED");
      return true;
    },
  );
  now += 15_000;
  await assert.rejects(
    runSystemQrCancellation("timeout-invoice", cancel),
    SystemQrCancellationError,
  );
  assert.equal(calls, 1);
  now += 45_000;
  await assert.rejects(
    runSystemQrCancellation("timeout-invoice", cancel),
    SystemQrCancellationError,
  );
  assert.equal(calls, 2);
});

test("fetch failure is throttled without storing the raw network message", async () => {
  await assert.rejects(
    runSystemQrCancellation("network-invoice", async () => {
      throw new TypeError("fetch failed: secret endpoint");
    }),
    (error: unknown) => {
      assert.ok(error instanceof SystemQrCancellationError);
      assert.ok(!error.publicMessage.includes("secret endpoint"));
      return true;
    },
  );
});
